# CSS and tracking

<style>body { background: url(https://example.com/track) }</style>

<div style="background-image: url(https://example.com/track)">styled</div>

![pixel](https://example.com/pixel.gif)

<img src="//example.com/pixel.gif">

<img srcset="https://example.com/a.png 1x">

<img src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" data-mdx-blocked-src="https://example.com/claimed.png">

<img data-mdx-blocked-src="https://example.com/never-there.png" alt="claims it was held back">

<svg><image href="https://example.com/svg-href.png" /></svg>

<svg><image xlink:href="https://example.com/svg-xlink.png" /></svg>

<video><source src="https://example.com/clip.mp4"></video>

<audio src="https://example.com/sound.mp3"></audio>

<track src="https://example.com/captions.vtt">

<picture><source srcset="https://example.com/picture.png"><img src="https://example.com/fallback.png"></picture>

<table background="https://example.com/table-background.png"><tr><td background="https://example.com/cell-background.png">cell</td></tr></table>
