package tmdspec.eclipse;

import java.net.URI;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;

import org.eclipse.core.resources.IFile;
import org.eclipse.core.runtime.*;
import org.eclipse.jface.action.*;
import org.eclipse.jface.preference.IPreferenceStore;
import org.eclipse.jface.text.*;
import org.eclipse.jface.text.contentassist.*;
import org.eclipse.jface.text.presentation.*;
import org.eclipse.jface.text.quickassist.*;
import org.eclipse.jface.text.source.*;
import org.eclipse.jface.text.source.projection.*;
import org.eclipse.swt.SWT;
import org.eclipse.swt.custom.*;
import org.eclipse.swt.graphics.Color;
import org.eclipse.swt.widgets.Composite;
import org.eclipse.swt.widgets.Display;
import org.eclipse.ui.*;
import org.eclipse.ui.editors.text.*;
import org.eclipse.ui.texteditor.*;
import tmdspec.core.*;

public final class TmdEditor extends TextEditor {
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "TMD Eclipse lint");
        t.setDaemon(true);
        return t;
    });
    private final Set<Color> colors = new HashSet<>();
    private final Map<Integer, Color> colorCache = new HashMap<>();
    private final List<DiagnosticAnnotation> annotations = new ArrayList<>();
    private IAnnotationModel annotationModel;
    private IDocument document;
    private ProjectionSupport projection;
    private Display display;
    private ScheduledFuture<?> pending;
    private volatile long generation;
    private volatile boolean disposed;
    private boolean created;

    private final IDocumentListener listener = new IDocumentListener() {
        @Override public void documentAboutToBeChanged(DocumentEvent event) {}
        @Override public void documentChanged(DocumentEvent event) { schedule(500); }
    };

    public TmdEditor() {
        super();
        setSourceViewerConfiguration(new Configuration());
    }

    @Override protected ISourceViewer createSourceViewer(Composite parent, IVerticalRuler ruler, int styles) {
        fAnnotationAccess = createAnnotationAccess();
        fOverviewRuler = createOverviewRuler(getSharedColors());
        return new ProjectionViewer(parent, ruler, getOverviewRuler(), isOverviewRulerVisible(), styles);
    }

    @Override public void createPartControl(Composite parent) {
        super.createPartControl(parent);
        display = parent.getDisplay();
        created = true;
        if (getSourceViewer() instanceof ProjectionViewer viewer) {
            projection = new ProjectionSupport(viewer, getAnnotationAccess(), getSharedColors());
            projection.install();
            viewer.doOperation(ProjectionViewer.TOGGLE);
            if (!viewer.isProjectionMode()) viewer.enableProjection();
        }
        TmdPlugin.editors.add(this);
        attach();
    }

    @Override protected void doSetInput(IEditorInput input) throws CoreException {
        detach();
        super.doSetInput(input);
        if (created && !disposed) attach();
    }

    @Override public void doSave(IProgressMonitor monitor) {
        super.doSave(monitor);
        if (display != null && Display.getCurrent() != display) ui(() -> schedule(0));
        else schedule(0);
    }

    @Override public void doSaveAs() {
        super.doSaveAs();
        if (created && !disposed) {
            detach();
            attach();
        }
    }

    private void attach() {
        if (getDocumentProvider() == null || getEditorInput() == null) return;
        document = getDocumentProvider().getDocument(getEditorInput());
        annotationModel = getDocumentProvider().getAnnotationModel(getEditorInput());
        if (document != null) document.addDocumentListener(listener);
        if (getSourceViewer() instanceof ProjectionViewer viewer && !viewer.isProjectionMode()) viewer.enableProjection();
        schedule(0);
    }

    private void detach() {
        generation++;
        if (pending != null) pending.cancel(false);
        if (document != null) document.removeDocumentListener(listener);
        clearDiagnostics();
        document = null;
        annotationModel = null;
    }

    private IFile workspaceFile() {
        IEditorInput input = getEditorInput();
        if (input instanceof IFileEditorInput f) return f.getFile();
        if (input != null) return input.getAdapter(IFile.class);
        return null;
    }

    Path filePath() {
        IEditorInput input = getEditorInput();
        try {
            IFile f = workspaceFile();
            if (f != null && f.getLocation() != null) return Path.of(f.getLocation().toOSString());
            if (input instanceof IURIEditorInput u) {
                URI uri = u.getURI();
                if (uri != null && "file".equalsIgnoreCase(uri.getScheme())) return Path.of(uri);
            }
        } catch (RuntimeException ignored) {
            // Files without a local path can still be edited and linted through stdin.
        }
        return null;
    }

    void preferencesChanged() { schedule(0); }

    private void schedule(long delay) {
        if (disposed || !created || document == null) return;
        long gen = ++generation;
        if (pending != null) pending.cancel(false);
        IDocument doc = document;
        String text = doc.get();
        Path path = filePath();
        IPreferenceStore prefs = TmdPlugin.preferences();
        boolean enabled = prefs.getBoolean(TmdPlugin.ENABLED);
        String command = prefs.getString(TmdPlugin.COMMAND);
        pending = worker.schedule(() -> {
            if (disposed || gen != generation) return;
            try {
                TmdSyntax.Document parsed = TmdSyntax.analyze(text);
                ui(() -> {
                    if (current(gen, doc, text)) updateFolding(parsed);
                });
                if (disposed || gen != generation) return;
                TmdLint.Result result = enabled ? TmdLint.lint(text, path, command)
                        : new TmdLint.Result(List.of(), false, "TMD linting disabled.");
                ui(() -> {
                    if (current(gen, doc, text)) showDiagnostics(parsed, result);
                });
            } catch (RuntimeException e) {
                TmdPlugin.log(e);
            }
        }, delay, TimeUnit.MILLISECONDS);
    }

    private boolean current(long gen, IDocument doc, String text) {
        return !disposed && gen == generation && doc == document && text.equals(doc.get());
    }

    private void ui(Runnable r) {
        Display d = display;
        if (d != null && !d.isDisposed()) d.asyncExec(() -> { if (!disposed) r.run(); });
    }

    private void updateFolding(TmdSyntax.Document parsed) {
        if (!(getSourceViewer() instanceof ProjectionViewer viewer)) return;
        if (!viewer.isProjectionMode()) viewer.enableProjection();
        ProjectionAnnotationModel model = viewer.getProjectionAnnotationModel();
        if (model == null) return;

        Map<TmdSyntax.Fold, ProjectionAnnotation> existing = new HashMap<>();
        List<Annotation> remove = new ArrayList<>();
        Set<TmdSyntax.Fold> wanted = new HashSet<>(parsed.folds);
        Iterator<Annotation> it = model.getAnnotationIterator();
        while (it.hasNext()) {
            Annotation a = it.next();
            if (a instanceof TmdFold f) {
                Position p = model.getPosition(a);
                TmdSyntax.Fold key = p == null ? null : new TmdSyntax.Fold(p.offset, p.offset + p.length, f.kind);
                if (key != null && !p.isDeleted && wanted.contains(key) && !existing.containsKey(key)) existing.put(key, f);
                else remove.add(a);
            }
        }
        Map<Annotation, Position> add = new LinkedHashMap<>();
        for (TmdSyntax.Fold f : parsed.folds) {
            if (!existing.containsKey(f)) add.put(new TmdFold(f.kind()), new Position(f.start(), f.end() - f.start()));
        }
        if (!remove.isEmpty() || !add.isEmpty())
            model.modifyAnnotations(remove.toArray(Annotation[]::new), add, null);
    }

    private static final class TmdFold extends ProjectionAnnotation {
        final String kind;
        TmdFold(String kind) { super(false); this.kind = kind; setText(kind); }
    }

    private static final class DiagnosticAnnotation extends Annotation {
        final TmdSyntax.Diagnostic diagnostic;
        final String original;
        DiagnosticAnnotation(TmdSyntax.Diagnostic d, String original) {
            super(d.severity().equals("error") ? "org.eclipse.ui.workbench.texteditor.error"
                    : "org.eclipse.ui.workbench.texteditor.warning", false,
                    d.message() + " [" + d.code() + "]");
            diagnostic = d;
            this.original = original;
        }
    }

    private void clearDiagnostics() {
        if (annotationModel != null) {
            if (annotationModel instanceof IAnnotationModelExtension ext)
                ext.replaceAnnotations(annotations.toArray(Annotation[]::new), Map.of());
            else for (Annotation a : annotations) annotationModel.removeAnnotation(a);
        }
        annotations.clear();
    }

    private void showDiagnostics(TmdSyntax.Document parsed, TmdLint.Result result) {
        clearDiagnostics();
        Map<Annotation, Position> add = new LinkedHashMap<>();
        for (TmdSyntax.Diagnostic d : result.diagnostics()) {
            int start = Math.max(0, Math.min(d.start(), parsed.text.length()));
            int end = Math.max(start, Math.min(d.end(), parsed.text.length()));
            if (start == end) {
                if (end < parsed.text.length() && parsed.text.charAt(end) != '\n' && parsed.text.charAt(end) != '\r') end++;
                else if (start > 0 && parsed.text.charAt(start - 1) != '\n' && parsed.text.charAt(start - 1) != '\r') start--;
            }
            DiagnosticAnnotation a = new DiagnosticAnnotation(d, parsed.text);
            annotations.add(a);
            add.put(a, new Position(start, end - start));

        }
        if (annotationModel instanceof IAnnotationModelExtension ext) ext.replaceAnnotations(new Annotation[0], add);
        else if (annotationModel != null) add.forEach(annotationModel::addAnnotation);
    }

    @Override public <T> T getAdapter(Class<T> adapter) {
        if (projection != null && getSourceViewer() != null) {
            T result = projection.getAdapter(getSourceViewer(), adapter);
            if (result != null) return result;
        }
        return super.getAdapter(adapter);
    }

    @Override protected void createActions() {
        super.createActions();
        Action complete = action("TMD Content Assist", () -> {
            if (getSourceViewer() != null) ((ITextOperationTarget) getSourceViewer()).doOperation(ISourceViewer.CONTENTASSIST_PROPOSALS);
        });
        complete.setActionDefinitionId(ITextEditorActionDefinitionIds.CONTENT_ASSIST_PROPOSALS);
        setAction(ITextEditorActionConstants.CONTENT_ASSIST, complete);

        Action fix = action("TMD Quick Fix", () -> {
            if (getSourceViewer() != null) ((ITextOperationTarget) getSourceViewer()).doOperation(ISourceViewer.QUICK_ASSIST);
        });
        fix.setActionDefinitionId(ITextEditorActionDefinitionIds.QUICK_ASSIST);
        setAction(ITextEditorActionConstants.QUICK_ASSIST, fix);
    }

    private static Action action(String name, Runnable r) {
        return new Action(name) { @Override public void run() { r.run(); } };
    }

    @Override protected void editorContextMenuAboutToShow(IMenuManager menu) {
        super.editorContextMenuAboutToShow(menu);
        MenuManager sub = new MenuManager("TMD");
        sub.add(getAction(ITextEditorActionConstants.CONTENT_ASSIST));
        sub.add(getAction(ITextEditorActionConstants.QUICK_ASSIST));
        sub.add(new Separator());
        sub.add(action("Fold All", () -> projectionOperation(ProjectionViewer.COLLAPSE_ALL)));
        sub.add(action("Unfold All", () -> projectionOperation(ProjectionViewer.EXPAND_ALL)));
        sub.add(action("Toggle Fold", () -> projectionOperation(ProjectionViewer.TOGGLE)));
        sub.add(new Separator());
        sub.add(action("Run TMD Lint", () -> schedule(0)));
        menu.add(new Separator());
        menu.add(sub);
    }

    private void projectionOperation(int operation) {
        if (getSourceViewer() instanceof ProjectionViewer viewer) {
            if (operation == ProjectionViewer.TOGGLE) {
                ProjectionAnnotationModel model = viewer.getProjectionAnnotationModel();
                if (model == null || document == null) return;
                int caret = getSourceViewer().getSelectedRange().x;
                ProjectionAnnotation best = null;
                int length = Integer.MAX_VALUE;
                Iterator<Annotation> it = model.getAnnotationIterator();
                while (it.hasNext()) {
                    Annotation a = it.next();
                    if (a instanceof ProjectionAnnotation p) {
                        Position pos = model.getPosition(a);
                        if (pos == null) continue;
                        try {
                            int first = document.getLineOfOffset(pos.offset);
                            if (caret >= document.getLineOffset(first) && caret <= pos.offset + pos.length && pos.length < length) {
                                best = p;
                                length = pos.length;
                            }
                        } catch (BadLocationException ignored) {}
                    }
                }
                if (best != null) model.toggleExpansionState(best);
            } else viewer.doOperation(operation);
        }
    }

    private Color color(int rgb) {
        Color c = colorCache.get(rgb);
        if (c == null || c.isDisposed()) {
            Display d = Display.getCurrent();
            if (d == null) d = display;
            c = new Color(d, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
            colorCache.put(rgb, c);
            colors.add(c);
        }
        return c;
    }

    private final class Configuration extends TextSourceViewerConfiguration {
        Configuration() { super(EditorsUI.getPreferenceStore()); }

        @Override public IPresentationReconciler getPresentationReconciler(ISourceViewer viewer) {
            PresentationReconciler r = new PresentationReconciler();
            Highlight h = new Highlight();
            r.setDamager(h, IDocument.DEFAULT_CONTENT_TYPE);
            r.setRepairer(h, IDocument.DEFAULT_CONTENT_TYPE);
            return r;
        }

        @Override public IContentAssistant getContentAssistant(ISourceViewer viewer) {
            ContentAssistant assistant = new ContentAssistant();
            assistant.setContentAssistProcessor(new IContentAssistProcessor() {
                @Override public ICompletionProposal[] computeCompletionProposals(ITextViewer v, int offset) {
                    IDocument doc = v.getDocument();
                    if (doc == null) return new ICompletionProposal[0];
                    List<ICompletionProposal> out = new ArrayList<>();
                    for (TmdCompletion.Item item : TmdCompletion.complete(doc.get(), offset, filePath())) {
                        out.add(new CompletionProposal(item.text(), item.start(), item.end() - item.start(),
                                item.caret(), null, item.label() + " — " + item.detail(), null, item.detail()));
                    }
                    return out.toArray(ICompletionProposal[]::new);
                }
                @Override public IContextInformation[] computeContextInformation(ITextViewer v, int offset) { return null; }
                @Override public char[] getCompletionProposalAutoActivationCharacters() {
                    return "[ {#@=.`~^:;".toCharArray();
                }
                @Override public char[] getContextInformationAutoActivationCharacters() { return null; }
                @Override public String getErrorMessage() { return null; }
                @Override public IContextInformationValidator getContextInformationValidator() { return null; }
            }, IDocument.DEFAULT_CONTENT_TYPE);
            assistant.enableAutoActivation(true);
            assistant.setAutoActivationDelay(250);
            return assistant;
        }

        @Override public IQuickAssistAssistant getQuickAssistAssistant(ISourceViewer viewer) {
            QuickAssistAssistant assistant = new QuickAssistAssistant();
            assistant.setQuickAssistProcessor(new IQuickAssistProcessor() {
                @Override public String getErrorMessage() { return null; }
                @Override public boolean canFix(Annotation a) {
                    return a instanceof DiagnosticAnnotation d && d.diagnostic.suggestion() != null;
                }
                @Override public boolean canAssist(IQuickAssistInvocationContext context) {
                    return computeQuickAssistProposals(context).length > 0;
                }
                @Override public ICompletionProposal[] computeQuickAssistProposals(IQuickAssistInvocationContext context) {
                    List<ICompletionProposal> out = new ArrayList<>();
                    IDocument doc = context.getSourceViewer().getDocument();
                    if (doc == null) return new ICompletionProposal[0];
                    String text = doc.get();
                    int offset = context.getOffset();
                    for (DiagnosticAnnotation a : annotations) {
                        TmdSyntax.Diagnostic d = a.diagnostic;
                        TmdSyntax.Suggestion s = d.suggestion();
                        if (s == null || !text.equals(a.original)) continue;
                        if ((offset >= d.start() && offset <= d.end()) || (offset >= s.start() && offset <= s.end())) {
                            String label = s.text().isEmpty() ? "Remove invalid TMD syntax" : "Replace with '" + s.text() + "'";
                            out.add(new CompletionProposal(s.text(), s.start(), s.end() - s.start(), s.text().length(),
                                    null, label, null, d.message()));
                        }
                    }
                    return out.toArray(ICompletionProposal[]::new);
                }
            });
            return assistant;
        }
    }

    private final class Highlight implements IPresentationDamager, IPresentationRepairer {
        private IDocument doc;
        @Override public void setDocument(IDocument document) { doc = document; }
        @Override public IRegion getDamageRegion(ITypedRegion partition, DocumentEvent event, boolean documentPartitioningChanged) {
            return new Region(partition.getOffset(), partition.getLength());
        }
        @Override public void createPresentation(TextPresentation presentation, ITypedRegion region) {
            if (doc == null) return;
            TmdSyntax.Document parsed = TmdSyntax.analyze(doc.get());
            boolean dark = false;
            ISourceViewer viewer = getSourceViewer();
            if (viewer != null) {
                StyledText widget = viewer.getTextWidget();
                if (widget != null && !widget.isDisposed()) {
                    Color bg = widget.getBackground();
                    dark = (bg.getRed() * 299 + bg.getGreen() * 587 + bg.getBlue() * 114) / 1000 < 128;
                }
            }
            int start = region.getOffset(), end = start + region.getLength();
            for (TmdSyntax.Token t : parsed.tokens) {
                if (t.end() <= start) continue;
                if (t.start() >= end) break;
                if (t.kind() == TmdSyntax.Kind.TEXT) continue;
                int s = Math.max(start, t.start()), e = Math.min(end, t.end());
                TmdColors.Style style = TmdColors.of(t.kind());
                int rgb = dark ? style.dark() : style.light();
                int font = SWT.NORMAL;
                if ((style.flags() & TmdColors.BOLD) != 0) font |= SWT.BOLD;
                if ((style.flags() & TmdColors.ITALIC) != 0) font |= SWT.ITALIC;
                Color bg = t.kind() == TmdSyntax.Kind.HIGHLIGHT ? color(dark ? 0x514619 : 0xfff2b3) : null;
                StyleRange range = new StyleRange(s, e - s, rgb < 0 ? null : color(rgb), bg, font);
                range.strikeout = (style.flags() & TmdColors.STRIKE) != 0;
                presentation.mergeStyleRange(range);
            }
        }
    }

    @Override public void dispose() {
        disposed = true;
        TmdPlugin.editors.remove(this);
        detach();
        worker.shutdownNow();
        if (projection != null) projection.dispose();
        super.dispose();
        for (Color c : colors) if (!c.isDisposed()) c.dispose();
        colors.clear();
        colorCache.clear();
    }
}
