import { Extension } from "@tiptap/core";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    paragraphSpacing: {
      setSpaceBefore: (pt: number | null) => ReturnType;
      setSpaceAfter: (pt: number | null) => ReturnType;
      unsetParagraphSpacing: () => ReturnType;
    };
  }
}

function parsePtValue(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const num = parseFloat(trimmed);
  if (Number.isNaN(num)) return null;
  if (trimmed.endsWith("px")) return Math.round(num * 0.75);
  return Math.round(num);
}

export const ParagraphSpacing = Extension.create({
  name: "paragraphSpacing",

  addOptions() {
    return {
      types: ["paragraph", "heading"],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          spaceBefore: {
            default: null,
            parseHTML: (element) => parsePtValue(element.style.marginTop),
            renderHTML: (attributes) => {
              if (attributes.spaceBefore === null || attributes.spaceBefore === undefined) {
                return {};
              }
              return { style: `margin-top: ${attributes.spaceBefore}pt` };
            },
          },
          spaceAfter: {
            default: null,
            parseHTML: (element) => parsePtValue(element.style.marginBottom),
            renderHTML: (attributes) => {
              if (attributes.spaceAfter === null || attributes.spaceAfter === undefined) {
                return {};
              }
              return { style: `margin-bottom: ${attributes.spaceAfter}pt` };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setSpaceBefore:
        (pt: number | null) =>
        ({ commands }) => {
          return this.options.types.every((type: string) =>
            pt === null
              ? commands.resetAttributes(type, "spaceBefore")
              : commands.updateAttributes(type, { spaceBefore: pt })
          );
        },
      setSpaceAfter:
        (pt: number | null) =>
        ({ commands }) => {
          return this.options.types.every((type: string) =>
            pt === null
              ? commands.resetAttributes(type, "spaceAfter")
              : commands.updateAttributes(type, { spaceAfter: pt })
          );
        },
      unsetParagraphSpacing:
        () =>
        ({ commands }) => {
          return this.options.types.every(
            (type: string) =>
              commands.resetAttributes(type, "spaceBefore") &&
              commands.resetAttributes(type, "spaceAfter")
          );
        },
    };
  },
});
