/** Menus and panels of the notes view: only one is open, and Escape or a click outside closes it. */
export class Popovers {
  private root: HTMLElement;
  private menus: HTMLElement[];
  /** Button that opened each menu. */
  private triggers = new Map<HTMLElement, HTMLElement>();

  constructor(root: HTMLElement, menus: HTMLElement[]) {
    this.root = root;
    this.menus = menus;
    document.addEventListener("click", () => this.closeAll());
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const focusedIn = [...this.triggers].find(([menu]) => menu.contains(document.activeElement));
      this.closeAll();
      focusedIn?.[1].focus();
    });
  }

  public closeAll(except?: HTMLElement): void {
    this.menus.forEach((menu) => {
      // A menu opened from the overflow panel keeps the panel open
      if (menu === except || (except && menu.contains(except))) return;
      menu.classList.add("hidden");
      this.triggers.get(menu)?.setAttribute("aria-expanded", "false");
    });
    this.root.querySelectorAll(".folder-action-menu").forEach((m) => m.classList.add("hidden"));
  }

  public toggle(menu: HTMLElement, e: Event): void {
    e.stopPropagation();
    const willOpen = menu.classList.contains("hidden");
    this.closeAll(menu);
    menu.classList.toggle("hidden", !willOpen);
    const trigger = e.currentTarget as HTMLElement;
    this.triggers.set(menu, trigger);
    trigger.setAttribute("aria-expanded", String(willOpen));
  }
}
