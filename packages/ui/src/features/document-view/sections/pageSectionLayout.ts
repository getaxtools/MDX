import type { SectionLayout } from './SectionHost';

/**
 * Positions in the container's own CSS pixels, so that heights given to placeholders match what
 * was measured whatever the zoom of the document.
 */
export function pageSectionLayout(container: HTMLElement, scrollArea: HTMLElement): SectionLayout {
  const scale = () => {
    const height = container.getBoundingClientRect().height;
    return container.offsetHeight > 0 && height > 0 ? height / container.offsetHeight : 1;
  };
  const containerTopInArea = () =>
    container.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top;
  return {
    visibleBand() {
      const top = -containerTopInArea() / scale();
      return { top, bottom: top + scrollArea.clientHeight / scale() };
    },
    heightOf: (section) => section.offsetHeight,
    scrollTo(top) {
      scrollArea.scrollTop += containerTopInArea() + top * scale();
    },
    observeHeight(section, onChange) {
      if (typeof globalThis.ResizeObserver !== 'function') return () => undefined;
      let isFirstReport = true;
      const observer = new ResizeObserver(() => {
        // The observer reports the size it starts with; only later changes matter.
        if (isFirstReport) isFirstReport = false;
        else onChange();
      });
      observer.observe(section);
      return () => observer.disconnect();
    },
  };
}
