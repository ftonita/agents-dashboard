import React from "react";

export default function SessionSelect({ text, children, ...props }) {
  return (
    <div className="session-select" data-disabled={props.disabled || undefined}>
      <select {...props}>{children}</select>
      <span className="session-select-value" aria-hidden="true">{text}</span>
    </div>
  );
}
