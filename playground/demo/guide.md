# Markdown guide #guide

This guide contains *italic text*, **bold text**, <u>underlined text</u>, and ~~outdated text~~. Read the [CommonMark specification](https://spec.commonmark.org/) for more details.

## Lists #lists

- Apples
- Bananas
  - Green bananas
  - Ripe bananas
- Cherries

1. Write a document
2. Select the documents to search
3. Run a query

### Task lists

- [ ] Try the Markdown queries #practice @alice
- [x] Read the introduction #practice @bob

## Data

| Name | Role |
| --- | --- |
| Alice | Editor |
| Bob | Developer |

> Keep each document focused on one subject.

Use `mdquery` to search Markdown nodes.

```sh
mdquery select text from guide.md where header
```

---

# Further reading

![A diagram of a document](https://example.com/document.png)

Visit the [TMD project](https://github.com/lenik/tmdspec) for the task format.

## Shopping list #shopping

- Apples
- Bananas
- Cherries
- Dates
- Elderberries
- Figs
