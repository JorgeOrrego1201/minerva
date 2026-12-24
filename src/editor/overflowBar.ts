interface OverflowItem {
  el: HTMLElement;
  /** Keeps the place of the element in the bar while it is in the panel. */
  marker: Comment;
  /** The `.tb-sep` that follows it, if any. */
  separator: HTMLElement | null;
}

/**
 * Keeps a bar in one row: what doesn't fit is moved to a panel. The elements themselves are
 * moved, not copied, so their listeners, state and keyboard access stay the same.
 */
export class OverflowBar {
  private readonly items: OverflowItem[];
  private lastWidth = -1;

  /** `items` in the order in which they leave the bar. `trigger` opens the panel, if it is only for them. */
  constructor(
    private readonly bar: HTMLElement,
    items: HTMLElement[],
    private readonly panel: HTMLElement,
    private readonly trigger: HTMLElement | null,
    private readonly beforeFit: () => void,
  ) {
    this.items = items.map((el) => {
      const marker = document.createComment("");
      el.before(marker);
      const next = el.nextElementSibling;
      return {
        el,
        marker,
        separator: next?.classList.contains("tb-sep") ? (next as HTMLElement) : null,
      };
    });
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => this.fit()).observe(bar);
    }
  }

  /** Call it when something other than the width of the bar changes how much fits. */
  public refresh(): void {
    this.lastWidth = -1;
    this.fit();
  }

  private fit(): void {
    const width = this.bar.clientWidth;
    if (width === 0 || width === this.lastWidth) return;
    this.lastWidth = width;
    this.beforeFit();
    const focused = document.activeElement as HTMLElement | null;

    for (const { el, marker, separator } of this.items) {
      marker.after(el);
      separator?.classList.remove("hidden");
    }
    this.trigger?.classList.add("hidden");
    const overflows = () => this.bar.scrollWidth > this.bar.clientWidth;
    if (overflows()) {
      this.trigger?.classList.remove("hidden");
      const moved: OverflowItem[] = [];
      for (const item of this.items) {
        if (!overflows()) break;
        item.separator?.classList.add("hidden");
        this.panel.appendChild(item.el);
        moved.push(item);
      }
      // Same order as in the bar
      moved
        .sort((a, b) =>
          a.marker.compareDocumentPosition(b.marker) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
        )
        .forEach((item) => this.panel.appendChild(item.el));
    }
    this.panel.classList.toggle("is-empty", this.panel.childElementCount === 0);

    if (focused && this.items.some((i) => i.el.contains(focused))) focused.focus();
  }
}
