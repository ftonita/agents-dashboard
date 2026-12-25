import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { previewPosition } from "./preview-position.mjs";

export default function CapabilityPreview({ trigger, pinned, id, onDismiss, onEnter, onLeave, children }) {
  const panel = useRef(null);
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    if (!trigger) return;
    const ancestors = [];
    for (let node = trigger; node; node = node.parentElement) ancestors.push(node);
    function update() {
      const rect = trigger.getBoundingClientRect();
      const graph = trigger.closest(".graph-canvas")?.getBoundingClientRect();
      const outside = graph && (rect.right <= graph.left || rect.left >= graph.right || rect.bottom <= graph.top || rect.top >= graph.bottom);
      const outsideViewport = rect.right <= 0 || rect.left >= document.documentElement.clientWidth || rect.bottom <= 0 || rect.top >= window.innerHeight;
      if (outsideViewport || outside || !trigger.isConnected || !rect.width || !rect.height ||
          ancestors.some((node) => node.hidden || (node.tagName === "DETAILS" && !node.open))) {
        onDismiss();
        return;
      }
      const next = previewPosition(rect, panel.current.getBoundingClientRect(), {
        width: document.documentElement.clientWidth,
        height: window.innerHeight,
      });
      setPosition((previous) => previous?.left === next.left && previous?.top === next.top ? previous : next);
    }
    function keyDown(event) {
      if (event.key === "Escape") onDismiss();
    }
    function pointerDown(event) {
      if (!trigger.contains(event.target) && !panel.current.contains(event.target)) onDismiss();
    }
    const resize = new ResizeObserver(update);
    resize.observe(trigger);
    resize.observe(panel.current);
    const graph = trigger.closest(".graph-content");
    if (graph) resize.observe(graph);
    const mutations = new MutationObserver(update);
    for (const node of ancestors) {
      mutations.observe(node, { attributes: true, attributeFilter: ["style", "hidden", "open", "class"] });
    }
    if (graph) mutations.observe(graph, { childList: true, characterData: true, subtree: true });
    window.addEventListener("resize", update);
    document.addEventListener("scroll", update, true);
    document.addEventListener("keydown", keyDown);
    document.addEventListener("pointerdown", pointerDown);
    update();
    return () => {
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", update);
      document.removeEventListener("scroll", update, true);
      document.removeEventListener("keydown", keyDown);
      document.removeEventListener("pointerdown", pointerDown);
    };
  }, [trigger, onDismiss]);
  return createPortal(
    <div
      ref={panel}
      className={`capability-preview ${pinned ? "is-pinned" : ""}`}
      id={id}
      role="region"
      aria-label="Сведения об инструменте"
      style={{ ...position, visibility: position ? "visible" : "hidden" }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onFocus={onEnter}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onLeave(); }}
    >
      {children}
      <button type="button" className="preview-close" aria-label="Закрыть сведения об инструменте" onClick={onDismiss}>Закрыть</button>
    </div>,
    document.body,
  );
}
