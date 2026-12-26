package tmdspec.intellij;

import com.intellij.lang.*;
import com.intellij.lexer.*;
import com.intellij.openapi.fileTypes.*;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.psi.*;
import com.intellij.psi.tree.*;
import com.intellij.extapi.psi.*;
import com.intellij.openapi.editor.colors.TextAttributesKey;
import com.intellij.openapi.editor.markup.*;
import com.intellij.ui.JBColor;
import tmdspec.core.*;

import javax.swing.Icon;
import java.awt.*;
import java.util.*;
import java.util.List;

public final class TmdLanguage extends Language {
    public static final TmdLanguage INSTANCE = new TmdLanguage();
    public static final IFileElementType FILE = new IFileElementType(INSTANCE);
    static final EnumMap<TmdSyntax.Kind, IElementType> TYPES = new EnumMap<>(TmdSyntax.Kind.class);
    static final Map<IElementType, TextAttributesKey> KEYS = new LinkedHashMap<>();

    private TmdLanguage() { super("TMD", "text/x-tmd"); }

    static {
        for (TmdSyntax.Kind kind : TmdSyntax.Kind.values()) {
            IElementType type = new IElementType("TMD_" + kind.name(), INSTANCE);
            TYPES.put(kind, type);
            TmdColors.Style s = TmdColors.of(kind);
            TextAttributes a = new TextAttributes();
            if (s.light() >= 0) a.setForegroundColor(new JBColor(s.light(), s.dark()));
            int font = Font.PLAIN;
            if ((s.flags() & TmdColors.BOLD) != 0) font |= Font.BOLD;
            if ((s.flags() & TmdColors.ITALIC) != 0) font |= Font.ITALIC;
            a.setFontType(font);
            if ((s.flags() & TmdColors.STRIKE) != 0) {
                a.setEffectType(EffectType.STRIKEOUT);
                a.setEffectColor(new JBColor(0x8a4b4b, 0xc99a9a));
            }
            if (kind == TmdSyntax.Kind.HIGHLIGHT) a.setBackgroundColor(new JBColor(0xfff2b3, 0x514619));
            KEYS.put(type, TextAttributesKey.createTextAttributesKey("TMD_" + kind.name(), a));
        }
    }

    static java.nio.file.Path path(PsiFile file) {
        if (file == null) return null;
        VirtualFile v = file.getOriginalFile().getVirtualFile();
        if (v != null && v.isInLocalFileSystem()) {
            try { return v.toNioPath(); } catch (RuntimeException ignored) {}
        }
        return null;
    }

    public static final class FileType extends LanguageFileType {
        public static final FileType INSTANCE = new FileType();
        private FileType() { super(TmdLanguage.INSTANCE); }
        @Override public String getName() { return "TMD"; }
        @Override public String getDescription() { return "Todo Markdown document"; }
        @Override public String getDefaultExtension() { return "tmd"; }
        @Override public Icon getIcon() { return com.intellij.icons.AllIcons.FileTypes.Text; }
        @Override public String getCharset(VirtualFile file, byte[] content) {
            return "UTF-8";
        }
    }

    public static final class TmdLexer extends LexerBase {
        private CharSequence buffer = "";
        private int bufferEnd;
        private List<TmdSyntax.Token> tokens = List.of();
        private int index;

        @Override public void start(CharSequence buffer, int startOffset, int endOffset, int initialState) {
            this.buffer = buffer;
            this.bufferEnd = endOffset;
            // Analyze the complete buffer to preserve context when the IDE restarts in the middle.
            String text = buffer.toString();
            TmdSyntax.Document d = TmdSyntax.analyze(text);
            List<TmdSyntax.Token> selected = new ArrayList<>();
            for (TmdSyntax.Token t : d.tokens) {
                if (t.end() <= startOffset) continue;
                if (t.start() >= endOffset) break;
                selected.add(new TmdSyntax.Token(Math.max(startOffset, t.start()), Math.min(endOffset, t.end()), t.kind()));
            }
            tokens = selected;
            index = 0;
        }
        // A noninitial state prevents incremental highlighting from retaining stale multiline context.
        @Override public int getState() { return 1; }
        @Override public IElementType getTokenType() {
            return index < tokens.size() ? TYPES.get(tokens.get(index).kind()) : null;
        }
        @Override public int getTokenStart() { return index < tokens.size() ? tokens.get(index).start() : bufferEnd; }
        @Override public int getTokenEnd() { return index < tokens.size() ? tokens.get(index).end() : bufferEnd; }
        @Override public void advance() { if (index < tokens.size()) index++; }
        @Override public CharSequence getBufferSequence() { return buffer; }
        @Override public int getBufferEnd() { return bufferEnd; }
    }

    public static final class Definition implements ParserDefinition {
        @Override public Lexer createLexer(Project project) { return new TmdLexer(); }
        @Override public PsiParser createParser(Project project) {
            return (root, builder) -> {
                PsiBuilder.Marker marker = builder.mark();
                while (!builder.eof()) builder.advanceLexer();
                marker.done(root);
                return builder.getTreeBuilt();
            };
        }
        @Override public IFileElementType getFileNodeType() { return FILE; }
        @Override public TokenSet getCommentTokens() { return TokenSet.create(TYPES.get(TmdSyntax.Kind.COMMENT)); }
        @Override public TokenSet getStringLiteralElements() { return TokenSet.EMPTY; }
        @Override public PsiElement createElement(ASTNode node) { return new ASTWrapperPsiElement(node); }
        @Override public PsiFile createFile(FileViewProvider viewProvider) { return new TmdFile(viewProvider); }
    }

    public static final class TmdFile extends PsiFileBase {
        TmdFile(FileViewProvider provider) { super(provider, TmdLanguage.INSTANCE); }
        @Override public com.intellij.openapi.fileTypes.FileType getFileType() { return FileType.INSTANCE; }
        @Override public String toString() { return "TMD file"; }
    }

    public static final class Highlighter implements SyntaxHighlighter {
        @Override public Lexer getHighlightingLexer() { return new TmdLexer(); }
        @Override public TextAttributesKey[] getTokenHighlights(IElementType type) {
            TextAttributesKey key = KEYS.get(type);
            return key == null ? TextAttributesKey.EMPTY_ARRAY : new TextAttributesKey[]{key};
        }
    }

    public static final class HighlighterFactory extends SyntaxHighlighterFactory {
        @Override public SyntaxHighlighter getSyntaxHighlighter(Project project, VirtualFile file) {
            return new Highlighter();
        }
    }
}
