# Raw HTML tag tricks

Markup that hides a closing tag where the browser does not read one.

<details><summary>A comment</summary>

<!-- </details> -->

Text inside the details, after a comment that names its closing tag.

</details>

<details><summary>A quoted value</summary>

<img alt="a > b </details>" src="picture.png">

Text inside the details, after an attribute value that holds its closing tag.

</details>

<details><summary>A bogus comment</summary>

<!x </details> >

Text inside the details, after a bogus comment.

</details>

<div>
</ </div>

Text inside the div, after an end tag with no name.

</div>

<div class="box"/>

Text inside the box, because a div written self-closing stays open.

</div>

<div>
<textarea></div></textarea>
<xmp></div></xmp>

Text inside the div, after raw text that holds its closing tag.

</div>

<svg viewBox="0 0 10 10"><path d="M0 0h10"/><circle r="1"/></svg>

Text after a picture whose shapes are written self-closing.

<DIV>

Text inside a div written in capitals.

</Div>

The last paragraph.
