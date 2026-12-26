package tmdspec.intellij;

import com.intellij.codeInsight.completion.*;
import com.intellij.codeInsight.lookup.LookupElementBuilder;
import com.intellij.lang.ASTNode;
import com.intellij.lang.Commenter;
import com.intellij.lang.folding.*;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.colors.TextAttributesKey;
import com.intellij.openapi.fileTypes.SyntaxHighlighter;
import com.intellij.openapi.options.colors.*;
import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.util.TextRange;
import com.intellij.psi.PsiElement;
import com.intellij.psi.PsiFile;
import tmdspec.core.*;

import javax.swing.Icon;
import java.util.*;

public final class TmdEditing {
    private TmdEditing() {}

    public static final class Folding extends FoldingBuilderEx implements DumbAware {
        @Override public FoldingDescriptor[] buildFoldRegions(PsiElement root, Document document, boolean quick) {
            ASTNode node = root.getNode();
            if (node == null) return FoldingDescriptor.EMPTY_ARRAY;
            List<FoldingDescriptor> out = new ArrayList<>();
            for (TmdSyntax.Fold f : TmdSyntax.analyze(document.getText()).folds) {
                if (f.end() <= document.getTextLength() && f.start() < f.end()) {
                    out.add(new FoldingDescriptor(node, new TextRange(f.start(), f.end()), null, " ... " + f.kind()));
                }
            }
            return out.toArray(FoldingDescriptor.EMPTY_ARRAY);
        }
        @Override public String getPlaceholderText(ASTNode node) { return "..."; }
        @Override public boolean isCollapsedByDefault(ASTNode node) { return false; }
    }

    public static final class Completion extends CompletionContributor implements DumbAware {
        @Override public void fillCompletionVariants(CompletionParameters parameters, CompletionResultSet result) {
            PsiFile file = parameters.getOriginalFile();
            if (file.getFileType() != TmdLanguage.FileType.INSTANCE) return;
            String text = parameters.getEditor().getDocument().getText();
            int offset = parameters.getOffset();
            List<TmdCompletion.Item> items = TmdCompletion.complete(text, offset, TmdLanguage.path(file));
            for (TmdCompletion.Item item : items) {
                String prefix = text.substring(item.start(), offset);
                LookupElementBuilder lookup = LookupElementBuilder.create(item, item.label())
                        .withTypeText(item.detail(), true)
                        .withInsertHandler((context, element) -> {
                            Document doc = context.getDocument();
                            int start = context.getStartOffset();
                            int tail = context.getTailOffset();
                            int end = Math.min(doc.getTextLength(), tail + Math.max(0, item.end() - offset));
                            doc.replaceString(start, end, item.text());
                            int caret = start + item.caret();
                            context.getEditor().getCaretModel().moveToOffset(caret);
                            context.setTailOffset(caret);
                            context.commitDocument();
                        });
                result.withPrefixMatcher(prefix).addElement(lookup);
            }
            result.stopHere();
        }

        @Override public boolean invokeAutoPopup(PsiElement position, char typeChar) {
            return typeChar == '[' || typeChar == '{' || typeChar == '#' || typeChar == '@'
                    || typeChar == '=' || typeChar == '.' || typeChar == '`' || typeChar == '~'
                    || typeChar == '^' || typeChar == ':' || typeChar == ' ';
        }
    }

    public static final class Comments implements Commenter {
        @Override public String getLineCommentPrefix() { return null; }
        @Override public String getBlockCommentPrefix() { return "<!--"; }
        @Override public String getBlockCommentSuffix() { return "-->"; }
        @Override public String getCommentedBlockCommentPrefix() { return null; }
        @Override public String getCommentedBlockCommentSuffix() { return null; }
    }

    public static final class Colors implements ColorSettingsPage {
        @Override public Icon getIcon() { return com.intellij.icons.AllIcons.FileTypes.Text; }
        @Override public SyntaxHighlighter getHighlighter() { return new TmdLanguage.Highlighter(); }
        @Override public String getDisplayName() { return "TMD"; }
        @Override public AttributesDescriptor[] getAttributeDescriptors() {
            List<AttributesDescriptor> out = new ArrayList<>();
            for (TmdSyntax.Kind k : TmdSyntax.Kind.values()) {
                if (k == TmdSyntax.Kind.TEXT) continue;
                String name = k.name().toLowerCase(Locale.ROOT).replace('_', ' ');
                name = Character.toUpperCase(name.charAt(0)) + name.substring(1);
                out.add(new AttributesDescriptor(name, TmdLanguage.KEYS.get(TmdLanguage.TYPES.get(k))));
            }
            return out.toArray(AttributesDescriptor[]::new);
        }
        @Override public ColorDescriptor[] getColorDescriptors() { return ColorDescriptor.EMPTY_ARRAY; }
        @Override public String getDemoText() {
            return """
                    ---
                    title: Release plan
                    ---
                    <!-- tmd: mode=preview; sidebar=outline; order=due -->
                    # Release plan
                    - [ ] Prepare release @alice #release {.highlight #launch color=#0a66c2} [ priority:: 1 ] ^prepare
                      - [x] Write notes
                      - [-] Closed task
                      - [/] Cancelled task
                    - [ ] Personal reminder {.private}
                    See [[roadmap#release|the roadmap]] and ==important details==.
                    ![Architecture](img.png){width=640 height=360}
                    ```mermaid
                    flowchart LR
                      A[Draft] --> B[Publish]
                    ```
                    $$
                    E = mc^2
                    $$
                    <!-- Comment -->
                    """;
        }
        @Override public Map<String, TextAttributesKey> getAdditionalHighlightingTagToDescriptorMap() { return null; }
    }
}
