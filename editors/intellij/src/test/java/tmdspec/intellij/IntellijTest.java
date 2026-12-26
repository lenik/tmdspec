package tmdspec.intellij;

import com.intellij.psi.tree.IElementType;
import java.nio.file.*;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.*;

public final class IntellijTest {
    public static void main(String[] args) throws Exception {
        String text = "# Heading\n- [ ] task #tag\n```\n- [ ] code\n```\n";
        TmdLanguage.TmdLexer lexer = new TmdLanguage.TmdLexer();
        lexer.start(text, 0, text.length(), 0);
        int position = 0;
        while (lexer.getTokenType() != null) {
            if (lexer.getTokenStart() != position || lexer.getTokenEnd() <= position)
                throw new AssertionError("Lexer did not advance continuously");
            position = lexer.getTokenEnd();
            lexer.advance();
        }
        if (position != text.length()) throw new AssertionError("Lexer did not consume the document");

        int start = text.indexOf("- [ ] code");
        lexer.start(text, start, text.length(), 1);
        IElementType type = lexer.getTokenType();
        if (type != TmdLanguage.TYPES.get(tmdspec.core.TmdSyntax.Kind.CODE))
            throw new AssertionError("Restarted lexer lost code context: " + type);

        Document xml = DocumentBuilderFactory.newInstance().newDocumentBuilder()
                .parse(Files.newInputStream(Path.of("src/main/resources/META-INF/plugin.xml")));
        NodeList all = xml.getElementsByTagName("*");
        int count = 0;
        for (int i = 0; i < all.getLength(); i++) {
            Element e = (Element) all.item(i);
            for (String attr : new String[]{"implementationClass", "implementation", "instance"}) {
                String name = e.getAttribute(attr);
                if (name.startsWith("tmdspec.")) {
                    Class<?> cls = Class.forName(name);
                    String field = e.getAttribute("fieldName");
                    if (!field.isEmpty()) cls.getField(field).get(null);
                    else cls.getDeclaredConstructor().newInstance();
                    count++;
                }
            }
        }
        if (count != 9) throw new AssertionError("Unexpected extension count: " + count);
        System.out.println("IntelliJ lexer and extension registration tests passed.");
    }
}
