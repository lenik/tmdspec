package tmdspec.eclipse;

import java.util.*;
import org.eclipse.core.runtime.*;
import org.eclipse.jface.preference.*;
import org.eclipse.swt.SWT;
import org.eclipse.swt.layout.*;
import org.eclipse.swt.widgets.*;
import org.eclipse.ui.IWorkbench;
import org.eclipse.ui.IWorkbenchPreferencePage;
import org.eclipse.ui.plugin.AbstractUIPlugin;

public final class TmdPlugin extends AbstractUIPlugin {
    public static final String ID = "org.tmdspec.eclipse";
    static final String COMMAND = "lint.command";
    static final String ENABLED = "lint.enabled";
    static final Set<TmdEditor> editors = Collections.newSetFromMap(new WeakHashMap<>());
    private static TmdPlugin instance;

    public TmdPlugin() { instance = this; }

    static IPreferenceStore preferences() {
        IPreferenceStore store = instance.getPreferenceStore();
        store.setDefault(COMMAND, "");
        store.setDefault(ENABLED, true);
        return store;
    }

    static void log(Throwable e) {
        if (instance != null) instance.getLog().log(new Status(IStatus.WARNING, ID, e.toString(), e));
    }

    public static final class Preferences extends PreferencePage implements IWorkbenchPreferencePage {
        private Button enabled;
        private Text command;

        @Override public void init(IWorkbench workbench) { setPreferenceStore(preferences()); }

        @Override protected Control createContents(Composite parent) {
            Composite panel = new Composite(parent, SWT.NONE);
            panel.setLayout(new GridLayout(1, false));
            enabled = new Button(panel, SWT.CHECK);
            enabled.setText("Enable TMD linting");
            Label label = new Label(panel, SWT.WRAP);
            label.setText("Linter executable (leave empty to use tmdspec, then tmdlint):");
            command = new Text(panel, SWT.BORDER);
            command.setLayoutData(new GridData(SWT.FILL, SWT.CENTER, true, false));
            Label note = new Label(panel, SWT.WRAP);
            note.setText("If the executable is unavailable, built-in diagnostics are displayed.");
            enabled.setSelection(preferences().getBoolean(ENABLED));
            command.setText(preferences().getString(COMMAND));
            return panel;
        }

        @Override protected void performDefaults() {
            enabled.setSelection(true);
            command.setText("");
            super.performDefaults();
        }

        @Override public boolean performOk() {
            IPreferenceStore store = preferences();
            store.setValue(ENABLED, enabled.getSelection());
            store.setValue(COMMAND, command.getText().trim());
            if (store instanceof IPersistentPreferenceStore persistent) {
                try { persistent.save(); } catch (java.io.IOException e) { log(e); }
            }
            for (TmdEditor editor : new ArrayList<>(editors)) editor.preferencesChanged();
            return true;
        }
    }
}
