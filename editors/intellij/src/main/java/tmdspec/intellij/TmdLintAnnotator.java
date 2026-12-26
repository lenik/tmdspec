package tmdspec.intellij;

import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer;
import com.intellij.codeInsight.intention.IntentionAction;
import com.intellij.ide.util.PropertiesComponent;
import com.intellij.lang.annotation.*;
import com.intellij.openapi.editor.*;
import com.intellij.openapi.options.Configurable;
import com.intellij.openapi.progress.ProgressManager;
import com.intellij.openapi.project.*;
import com.intellij.openapi.util.TextRange;
import com.intellij.psi.*;
import tmdspec.core.*;

import javax.swing.*;
import java.awt.*;
import java.nio.file.Path;

public final class TmdLintAnnotator extends ExternalAnnotator<TmdLintAnnotator.Input, TmdLintAnnotator.Output>
        implements DumbAware {
    public record Input(String text, Path file, String command, boolean enabled) {}
    public record Output(Input input, TmdLint.Result result) {}

    @Override public Input collectInformation(PsiFile file) {
        if (file.getFileType() != TmdLanguage.FileType.INSTANCE) return null;
        Document doc = PsiDocumentManager.getInstance(file.getProject()).getDocument(file);
        String text = doc == null ? file.getText() : doc.getText();
        return new Input(text, TmdLanguage.path(file), Settings.command(), Settings.enabled());
    }

    @Override public Input collectInformation(PsiFile file, Editor editor, boolean hasErrors) {
        return collectInformation(file);
    }

    @Override public Output doAnnotate(Input input) {
        if (input == null || !input.enabled()) return null;
        ProgressManager.checkCanceled();
        TmdLint.Result result = TmdLint.lint(input.text(), input.file(), input.command());
        ProgressManager.checkCanceled();
        return new Output(input, result);
    }

    @Override public void apply(PsiFile file, Output output, AnnotationHolder holder) {
        if (output == null || !file.isValid()) return;
        Document doc = PsiDocumentManager.getInstance(file.getProject()).getDocument(file);
        String current = doc == null ? file.getText() : doc.getText();
        if (!current.equals(output.input().text())) return;
        for (TmdSyntax.Diagnostic d : output.result().diagnostics()) {
            HighlightSeverity severity = d.severity().equals("error") ? HighlightSeverity.ERROR : HighlightSeverity.WARNING;
            String message = d.message() + " [" + d.code() + "]";
            AnnotationBuilder b = holder.newAnnotation(severity, message);
            int start = Math.max(0, Math.min(d.start(), current.length()));
            int end = Math.max(start, Math.min(d.end(), current.length()));
            if (current.isEmpty()) {
                b.fileLevel();
            } else {
                if (end == start) {
                    if (end < current.length() && current.charAt(end) != '\n') end++;
                    else if (start > 0 && current.charAt(start - 1) != '\n') start--;
                    else if (end < current.length()) end++;
                }
                b.range(new TextRange(start, end));
            }
            if (d.suggestion() != null) b.withFix(new Fix(d.suggestion(), current));
            b.create();
        }
    }

    private static final class Fix implements IntentionAction, DumbAware {
        private final TmdSyntax.Suggestion suggestion;
        private final String original;
        Fix(TmdSyntax.Suggestion suggestion, String original) {
            this.suggestion = suggestion;
            this.original = original;
        }
        @Override public String getText() {
            return suggestion.text().isEmpty() ? "Remove invalid TMD syntax" : "Replace with '" + suggestion.text() + "'";
        }
        @Override public String getFamilyName() { return "Fix TMD diagnostic"; }
        @Override public boolean isAvailable(Project project, Editor editor, PsiFile file) {
            if (editor == null || file == null || !file.isWritable()) return false;
            return editor.getDocument().getText().equals(original);
        }
        @Override public void invoke(Project project, Editor editor, PsiFile file) {
            if (!isAvailable(project, editor, file)) return;
            editor.getDocument().replaceString(suggestion.start(), suggestion.end(), suggestion.text());
            PsiDocumentManager.getInstance(project).commitDocument(editor.getDocument());
        }
        @Override public boolean startInWriteAction() { return true; }
    }

    public static final class Settings implements Configurable {
        private static final String COMMAND = "tmdspec.lint.command";
        private static final String ENABLED = "tmdspec.lint.enabled";
        private JTextField command;
        private JCheckBox enabled;

        static String command() { return PropertiesComponent.getInstance().getValue(COMMAND, ""); }
        static boolean enabled() { return PropertiesComponent.getInstance().getBoolean(ENABLED, true); }

        @Override public String getDisplayName() { return "TMD"; }
        @Override public JComponent createComponent() {
            JPanel panel = new JPanel(new GridBagLayout());
            GridBagConstraints c = new GridBagConstraints();
            c.gridx = 0; c.gridy = 0; c.anchor = GridBagConstraints.WEST;
            c.insets = new Insets(4, 4, 4, 4); c.fill = GridBagConstraints.HORIZONTAL;
            enabled = new JCheckBox("Enable TMD linting", enabled());
            panel.add(enabled, c);
            c.gridy++;
            panel.add(new JLabel("Linter executable (leave empty to use tmdspec, then tmdlint):"), c);
            c.gridy++; c.weightx = 1;
            command = new JTextField(command(), 40);
            panel.add(command, c);
            c.gridy++;
            panel.add(new JLabel("If the executable is unavailable, built-in diagnostics are displayed."), c);
            c.gridy++; c.weighty = 1;
            panel.add(new JPanel(), c);
            return panel;
        }
        @Override public boolean isModified() {
            return command != null && (!command.getText().trim().equals(command()) || enabled.isSelected() != enabled());
        }
        @Override public void apply() {
            PropertiesComponent p = PropertiesComponent.getInstance();
            p.setValue(COMMAND, command.getText().trim(), "");
            p.setValue(ENABLED, enabled.isSelected(), true);
            for (Project project : ProjectManager.getInstance().getOpenProjects())
                DaemonCodeAnalyzer.getInstance(project).restart();
        }
        @Override public void reset() {
            if (command != null) {
                command.setText(command());
                enabled.setSelected(enabled());
            }
        }
        @Override public void disposeUIResources() { command = null; enabled = null; }
    }
}
