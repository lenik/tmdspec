'use strict';

module.exports = {
  "fields": {
    "priority": "Priority from 1 (highest) to 5 (lowest)",
    "tags": "Comma-separated tags",
    "assignee": "Comma-separated assignees",
    "fullname": "Display name of the preceding assignee",
    "email": "Email address of the preceding assignee",
    "est": "Estimated effort, for example 1h30m",
    "spent": "Recorded effort, for example 45m",
    "created": "Creation date and time",
    "started": "Start of the planned time range",
    "scheduled": "Planned work date and time",
    "due": "Deadline",
    "completion": "Completion date and time",
    "cancelled": "Cancellation date and time",
    "repeat": "Recurrence, for example every weekdays 09:00",
    "enc": "Encrypted task text"
  },
  "aliases": {
    "p": "priority",
    "tag": "tags",
    "id": "^task-id",
    "assignees": "assignee",
    "owner": "assignee",
    "at": "assignee",
    "full_name": "fullname",
    "full-name": "fullname",
    "mail": "email",
    "estimate": "est",
    "start": "started",
    "end": "due",
    "completed": "completion",
    "canceled": "cancelled",
    "recur": "repeat",
    "every": "repeat",
    "type": "lifecycle field"
  },
  "directives": {
    "mode": [
      "preview",
      "split",
      "source",
      "kanban"
    ],
    "sidebar": [
      "tree",
      "folder",
      "places",
      "outline",
      "none"
    ],
    "sidebar_compact": [
      "true",
      "false"
    ],
    "outline_numbering": [
      "true",
      "false"
    ],
    "order": [
      "default",
      "due",
      "due-desc",
      "start",
      "start-desc",
      "priority",
      "priority-desc",
      "alpha",
      "alpha-desc",
      "state",
      "state-desc"
    ],
    "group": [
      "none",
      "due",
      "due-desc",
      "priority",
      "priority-desc",
      "tag",
      "tag-desc",
      "state",
      "state-desc"
    ],
    "group_header": [
      "true",
      "false"
    ],
    "numbering": [
      "none",
      "source",
      "sequence"
    ],
    "restart": [
      "true",
      "false"
    ],
    "reversed": [
      "true",
      "false"
    ],
    "prefixed": [
      "true",
      "false"
    ],
    "look": [
      "box",
      "round",
      "diamond",
      "plain",
      "badge",
      "square",
      "pill",
      "check",
      "ring",
      "flag"
    ],
    "css": [
      "style.css"
    ]
  },
  "directiveAliases": {
    "view": "mode",
    "side_bar": "sidebar",
    "side_bar_compact": "sidebar_compact",
    "outline_num": "outline_numbering",
    "sidebar_numbering": "outline_numbering",
    "task_order": "order",
    "task_group": "group",
    "show_group_header": "group_header",
    "task_numbering": "numbering",
    "task_numbering_restart": "restart",
    "task_numbering_reversed": "reversed",
    "task_numbering_prefixed": "prefixed",
    "indicator": "look",
    "style": "css",
    "stylesheet": "css"
  },
  "css": [
    "color",
    "background",
    "background-color",
    "opacity",
    "font-weight",
    "font-style",
    "text-decoration",
    "border",
    "border-color",
    "border-radius",
    "width",
    "height",
    "max-width",
    "max-height",
    "float",
    "clear",
    "margin",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "shape-outside",
    "shape-margin",
    "shape-image-threshold",
    "style",
    "priority"
  ]
};
