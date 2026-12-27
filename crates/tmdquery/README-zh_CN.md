# tmdquery 命令行工具

`tmdquery` 使用 [Rust SDK](../tmd-core/README.md) 查询、编辑、转换、导出和检查 TMD 文档，并提供日程查询。

```text
tmdquery <action> [action arguments] [from <source> ...] [where <condition> ...] [order by <field> ...] [limit <n>]
```

完整语法见 [tmdquery 规范](../../doc/tmdquery.md)。`tmdquery` 是 [mdquery](../../doc/mdquery.md) 的变体，后者可以查询所有 Markdown 抽象语法树节点。

```bash
cargo build --release -p tmdquery
cargo install --path crates/tmdquery
```

使用 `-Dtmdquery=true` 配置 Meson 时，会构建并安装 `mdquery` 和 `tmdquery`。

## 查询

查询的每个部分都作为单独的命令行参数传递。只需为 shell 会特殊解释的参数添加引号或转义。

| 来源 | 选择范围 |
| --- | --- |
| 省略 `from`，或使用 `from search_dirs` | 默认搜索目录中的所有文档 |
| `from notes.tmd`、`from ./docs` | 一个文档或目录 |
| `from %project1` 或 `from '#project1'` | 带有 `project1` 标签的节点及其所有后代 |
| `from a.tmd, b.tmd` | 多个来源的并集 |

条件包括 `'#work'`、`@alice`、`^launch-task`、`open`、`done`、`private`、`overdue`，以及 `due within 3d` 或 `priority == 1` 这样的比较。可使用 `and`、`or` 和 `not` 组合条件；相邻条件之间可以省略 `and`。`echo` 和 `select` 还支持 `[left|right|full] join`。

## 操作

| 操作 | 用途 |
| --- | --- |
| `echo`、`select \*` | 输出完整的原始任务 |
| `select <field>, ...` | 将所选字段输出为 TMD 任务；以 `ROWNUM` 开头可输出编号列表 |
| `agenda [days <n>]` | 输出已逾期以及在指定天数内到期的任务（默认 7 天） |
| `describe <action> ...` | 估算查询成本而不执行查询；添加 `--json` 可输出 JSON |
| `tree` | 以编号树显示文档、标题和任务 |
| `grep PATTERN` | 搜索文档中的行 |
| `count` | 统计匹配的任务 |
| `check [STATE]`、`toggle` | 将任务状态改为 `open`、`done`、`closed` 或 `cancelled`，或在未完成和已完成之间切换 |
| `add TEXT` | 向文档或所选任务下添加任务 |
| `remove`、`rename`、`note` | 删除任务、重命名任务或追加备注 |
| `set FIELD=VALUE`、`tag`、`untag`、`assign` | 修改元数据、标签和负责人 |
| `move`、`copy`、`sort`、`archive` | 在文档内或文档之间整理任务 |
| `edit` | 在编辑器中打开所选文档 |
| `export --format FORMAT` | 导出为 Markdown、HTML、PDF、JSON、CSV 或 iCalendar |
| `convert FILE --to FORMAT` | 在 TMD、ChronoArchive（`.car`）和 Parlang（`.par`）之间转换 |
| `new PATH` | 创建文档 |
| `lint` | 检查重复 ID 和不一致的任务 |
| `index`、`paths` | 查看索引和搜索路径 |
| `undo` | 撤销最近一次命令行编辑 |
| `completion`、`help` | 输出 bash、zsh 或 fish 的补全脚本，或显示帮助 |

运行 `tmdquery help <action>` 可查看某个操作的选项。

## 示例

```bash
tmdquery echo
tmdquery select title, due where @alice and private and due within 3d
tmdquery select state, "'Task: '", title from '#project1' where done
tmdquery agenda days 7

tmdquery check from ./project1.tmd where ^launch-task
tmdquery --multiple check cancelled from '#project1' where open
tmdquery add "new task" --due tomorrow from ./doc1.tmd

tmdquery --dry-run remove from ./doc1.tmd where ^launch-task
tmdquery move --to ./other.tmd from ./doc1.tmd where ^launch-task
tmdquery undo
```

向文档添加任务时，新的根任务会插入到文档最后一个任务之后。使用 `where` 条件添加任务时，会在所选任务下创建子任务。

编辑命令匹配多个目标时会报错。使用 `--multiple` 可编辑多个目标。`--dry-run` 只显示将要进行的更改，不写入文件。

## 搜索路径与索引

`tmdquery` 会合并搜索当前项目目录、默认搜索目录、`TMDPATH` 中的目录以及通过 `--path DIR` 添加的目录。如果这些目录都不存在，则搜索当前目录。

可在 **首选项 → 常规** 中设置默认搜索目录，也可以直接将这些目录写入 `~/.config/tmdcheck/search.dirs`（或 `$XDG_CONFIG_HOME/tmdcheck/search.dirs`），每行一个目录。路径可以以 `~/` 开头。空行和以 `#` 开头的行会被忽略。在 Linux 和 macOS 上，`TMDPATH` 是以冒号分隔的目录列表。项目目录通过 `.tmdcheck` 或 `.git` 识别；`-C DIR` 可明确指定项目目录。

SQLite 索引默认位于 `~/.cache/tmdcheck/index-<hash>.db`；如果设置了 `XDG_CACHE_HOME`，则位于其下的对应目录。哈希值由规范化后的当前目录、项目目录和搜索路径计算得出，与这些路径的顺序无关。可使用 `--index-db DB` 或 `TMD_INDEX_DB` 指定其他位置。

每个命令都会自动同步索引。目录的修改时间决定是否需要重新列出该目录，文件元数据决定是否需要重新读取文档。`tmdquery index --status` 显示同步结果，`tmdquery index --rebuild` 重建索引。
