/** Sections with a `[data-section-toggle]` button that folds the element in its `aria-controls`. Remembered. */
export function bindCollapsibleSections(root: HTMLElement): void {
  root.querySelectorAll<HTMLButtonElement>("[data-section-toggle]").forEach((btn) => {
    const key = `minerva.section.${btn.dataset.sectionToggle}`;
    const body = root.querySelector<HTMLElement>(`#${btn.getAttribute("aria-controls")}`)!;
    const apply = (open: boolean) => {
      btn.setAttribute("aria-expanded", String(open));
      body.classList.toggle("hidden", !open);
    };
    try {
      apply(localStorage.getItem(key) !== "closed");
    } catch {
      apply(true);
    }
    btn.addEventListener("click", () => {
      const open = btn.getAttribute("aria-expanded") !== "true";
      apply(open);
      try {
        localStorage.setItem(key, open ? "open" : "closed");
      } catch {
        // ignore storage errors
      }
    });
  });
}
