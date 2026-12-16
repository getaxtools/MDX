# Markdown basics

This sample shows the Markdown you will use most. Switch to Edit to see how each part is written, and change anything you like: nothing is saved unless you save it.

- [Headings and emphasis](#headings-and-emphasis)
- [Lists and task lists](#lists-and-task-lists)
- [Links and pictures](#links-and-pictures)
- [Code](#code)
- [Tables](#tables)
- [Quotes and rules](#quotes-and-rules)

## Headings and emphasis

Start a heading with one to six `#` signs.

### A third level heading

Text can be _emphasised_, **strong**, _**both**_ or ~~struck through~~. A line that ends with a backslash\
breaks there.

## Lists and task lists

- Apples
- Pears
  - Conference
  - Williams

1. Open a file.
2. Read it.
3. Save your changes.

- [x] Write the outline
- [ ] Fill in the details

## Links and pictures

A link can go to [a heading in this document](#tables), to another file or to a web address. Web links open in your browser, after you confirm.

A picture is written like a link with a `!` in front. This one is part of the document itself:

![A green square](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAOklEQVR42u3OQQ0AAAgEoEtkIbPY3RbOBxsBSE2/EiEhISEhISEhISEhISEhISEhISEhISEhISGhOwvspTaIwDXDLQAAAABJRU5ErkJggg==)

## Code

Put `inline code` between backticks. A fenced block keeps its lines and can name its language:

```typescript
function greet(name: string): string {
  return `Hello, ${name}`;
}
```

## Tables

| Fruit | Colour | Count |
| :---- | :----: | ----: |
| Apple |  Red   |     4 |
| Pear  | Green  |    12 |

## Quotes and rules

> A quote starts with `>`.
>
> > Quotes can be nested.

A line of three dashes draws a rule.

---

That is the whole of the basics.
