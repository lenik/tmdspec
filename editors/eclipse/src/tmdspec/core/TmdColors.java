package tmdspec.core;

/** Shared light and dark syntax color palettes. */
public final class TmdColors {
    private TmdColors() {}

    public static final int BOLD = 1, ITALIC = 2, STRIKE = 4;

    public record Style(int light, int dark, int flags) {}

    public static Style of(TmdSyntax.Kind kind) {
        return switch (kind) {
            case TEXT -> new Style(-1, -1, 0);
            case HEADING -> new Style(0x0033a0, 0x6cb6ff, BOLD);
            case LIST -> new Style(0x7a3e9d, 0xc792ea, BOLD);
            case QUOTE -> new Style(0x6a737d, 0x9aa5b1, ITALIC);
            case TASK_OPEN -> new Style(0x0a66c2, 0x58a6ff, BOLD);
            case TASK_DONE -> new Style(0x287d3c, 0x73c991, 0);
            case TASK_CLOSED -> new Style(0x6e6e6e, 0xa0a0a0, 0);
            case TASK_CANCELLED -> new Style(0x8a4b4b, 0xc99a9a, STRIKE);
            case INVALID -> new Style(0xc62828, 0xff6b6b, BOLD);
            case ATTRIBUTE -> new Style(0x9a4d00, 0xe5b567, 0);
            case PRIVATE -> new Style(0xa02070, 0xf28ac8, BOLD);
            case METADATA_KEY -> new Style(0x7b1fa2, 0xd2a8ff, BOLD);
            case METADATA_VALUE -> new Style(0x006b6b, 0x79d4d4, 0);
            case IDENTIFIER -> new Style(0x005f87, 0x87ceeb, ITALIC);
            case TAG -> new Style(0x0b6e4f, 0x7ee787, 0);
            case ASSIGNEE -> new Style(0xb34700, 0xffab70, 0);
            case LINK -> new Style(0x0969da, 0x79c0ff, 0);
            case HIGHLIGHT -> new Style(0x8a5a00, 0xffd866, BOLD);
            case BOLD -> new Style(-1, -1, BOLD);
            case ITALIC -> new Style(-1, -1, ITALIC);
            case STRIKE -> new Style(-1, -1, STRIKE);
            case CODE -> new Style(0x6f4e37, 0xd7baa5, 0);
            case FENCE -> new Style(0x795548, 0xc9a58f, BOLD);
            case DIAGRAM -> new Style(0x315f72, 0x8ecae6, 0);
            case MATH -> new Style(0x8250df, 0xd2a8ff, ITALIC);
            case FRONT_MATTER -> new Style(0x57606a, 0xaab2bd, 0);
            case COMMENT -> new Style(0x6a737d, 0x8b949e, ITALIC);
            case DIRECTIVE -> new Style(0x00695c, 0x80cbc4, 0);
            case DIRECTIVE_KEY -> new Style(0x6a1b9a, 0xce93d8, BOLD);
            case DIRECTIVE_VALUE -> new Style(0x00695c, 0x80deea, 0);
        };
    }
}
