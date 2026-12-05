# Math

Formulas are written in TeX and typeset on this computer.

## Inline and display math

A single dollar sign on each side keeps a formula in the line, like $e^{i\pi} + 1 = 0$. Two dollar signs on their own lines set it apart:

$$
x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
$$

## Fractions, roots and powers

$$
\frac{a}{b} + \sqrt[3]{x} = y^{n+1}
$$

## Sums, integrals and limits

$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2} \qquad \int_0^1 x^2 \, dx = \frac{1}{3} \qquad \lim_{x \to 0} \frac{\sin x}{x} = 1
$$

## Matrices

$$
\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}
\begin{bmatrix} x \\ y \end{bmatrix}
$$

## Cases and aligned equations

$$
|x| = \begin{cases} x & \text{if } x \ge 0 \\ -x & \text{if } x < 0 \end{cases}
$$

$$
\begin{aligned} (a + b)^2 &= (a + b)(a + b) \\ &= a^2 + 2ab + b^2 \end{aligned}
$$

## Greek letters

$\alpha, \beta, \gamma, \delta, \theta, \lambda, \mu, \pi, \sigma, \phi, \omega, \Gamma, \Delta, \Sigma, \Omega$

## Common formulas

Binomial theorem:

$$
(x + y)^n = \sum_{k=0}^{n} \binom{n}{k} x^{n-k} y^k
$$

Normal distribution:

$$
f(x) = \frac{1}{\sigma \sqrt{2\pi}} \, e^{-\frac{1}{2}\left(\frac{x - \mu}{\sigma}\right)^2}
$$

## Writing and pasting formulas

- While editing, `Alt+=` opens the equation editor for a formula in the line, and `Ctrl+Shift+M` for a formula on its own lines.
- To paste a formula from Word, first turn on "Copy MathML to the clipboard as plain text" in Word's equation options.

## What is not supported

Typesetting follows KaTeX, which covers most of TeX's math but not its whole language. Commands that make links, such as `\href`, are switched off.
