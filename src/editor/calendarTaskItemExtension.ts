import TaskItem, { type TaskItemOptions } from "@tiptap/extension-task-item";
import { icons } from "../utils/icons";

export interface CalendarTaskItemOptions extends TaskItemOptions {
  onScheduleTask?: (taskText: string) => void;
}

export const CalendarTaskItem = TaskItem.extend<CalendarTaskItemOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      nested: true,
      onScheduleTask: undefined,
    };
  },

  addNodeView() {
    return ({ node, editor, getPos, HTMLAttributes }) => {
      const listItem = document.createElement("li");
      listItem.dataset.type = "taskItem";
      listItem.dataset.checked = String(Boolean(node.attrs.checked));
      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          listItem.setAttribute(key, String(value));
        }
      });

      const label = document.createElement("label");
      label.contentEditable = "false";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = Boolean(node.attrs.checked);

      const checkboxSpan = document.createElement("span");
      label.appendChild(checkbox);
      label.appendChild(checkboxSpan);

      const content = document.createElement("div");

      const scheduleBtn = document.createElement("button");
      scheduleBtn.type = "button";
      scheduleBtn.className = "task-schedule-btn";
      scheduleBtn.contentEditable = "false";
      scheduleBtn.title = "Agendar esta tarea como recordatorio en el calendario";
      scheduleBtn.innerHTML = icons.calendarPlus(15);

      let currentNode = node;
      const nameCheckbox = () => {
        const text = currentNode.firstChild?.textContent.trim();
        checkbox.setAttribute("aria-label", text || "Tarea sin texto");
      };
      nameCheckbox();

      checkbox.addEventListener("change", () => {
        if (!editor.isEditable) {
          checkbox.checked = Boolean(currentNode.attrs.checked);
          return;
        }
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos === null || pos === undefined) return;
        editor
          .chain()
          .focus(undefined, { scrollIntoView: false })
          .command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, {
              ...currentNode.attrs,
              checked: checkbox.checked,
            });
            return true;
          })
          .run();
      });

      scheduleBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      scheduleBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const text = currentNode.textContent.trim();
        this.options.onScheduleTask?.(text || "Tarea pendiente");
      });

      listItem.appendChild(label);
      listItem.appendChild(content);
      listItem.appendChild(scheduleBtn);

      return {
        dom: listItem,
        contentDOM: content,
        update: (updatedNode) => {
          if (updatedNode.type !== this.type) return false;
          currentNode = updatedNode;
          const checked = Boolean(updatedNode.attrs.checked);
          listItem.dataset.checked = String(checked);
          checkbox.checked = checked;
          nameCheckbox();
          return true;
        },
        stopEvent: (event) => {
          const target = event.target as HTMLElement | null;
          if (!target) return false;
          return target === scheduleBtn || Boolean(target.closest(".task-schedule-btn"));
        },
      };
    };
  },
});
