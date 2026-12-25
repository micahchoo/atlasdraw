import React, { useLayoutEffect, useRef, useEffect } from "react";
import { unstable_batchedUpdates } from "react-dom";

import { KEYS, queryFocusableElements } from "@atlasdraw/common";

import clsx from "clsx";

import "./Popover.scss";

type Props = {
  /** From the corner of the box it is in, as the size of that box is. */
  top: number;
  left: number;
  containerWidth: number;
  containerHeight: number;
  children?: React.ReactNode;
  onCloseRequest?(event: PointerEvent): void;
  className?: string;
};

export const Popover = ({
  children,
  left,
  top,
  onCloseRequest,
  containerWidth,
  containerHeight,
  className,
}: Props) => {
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = popoverRef.current;

    if (!container) {
      return;
    }

    // focus popover only if the caller didn't focus on something else nested
    // within the popover, which should take precedence. Fixes cases
    // like color picker listening to keydown events on containers nested
    // in the popover.
    if (!container.contains(document.activeElement)) {
      container.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === KEYS.TAB) {
        const focusableElements = queryFocusableElements(container);
        const { activeElement } = document;
        const currentIndex = focusableElements.findIndex(
          (element) => element === activeElement,
        );

        if (activeElement === container) {
          if (event.shiftKey) {
            focusableElements[focusableElements.length - 1]?.focus();
          } else {
            focusableElements[0].focus();
          }
          event.preventDefault();
          event.stopImmediatePropagation();
        } else if (currentIndex === 0 && event.shiftKey) {
          focusableElements[focusableElements.length - 1]?.focus();
          event.preventDefault();
          event.stopImmediatePropagation();
        } else if (
          currentIndex === focusableElements.length - 1 &&
          !event.shiftKey
        ) {
          focusableElements[0]?.focus();
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }
    };

    container.addEventListener("keydown", handleKeyDown);

    return () => container.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Keep the whole popover in its container; one that is larger scrolls.
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (popover) {
      const { offsetWidth, offsetHeight } = popover;
      const fit = (at: number, size: number, room: number) =>
        `${Math.max(0, Math.min(at, room - size))}px`;
      popover.style.left = fit(left, offsetWidth, containerWidth);
      popover.style.top = fit(top, offsetHeight, containerHeight);
    }
  }, [top, left, containerWidth, containerHeight]);

  useEffect(() => {
    if (onCloseRequest) {
      const handler = (event: PointerEvent) => {
        if (!popoverRef.current?.contains(event.target as Node)) {
          unstable_batchedUpdates(() => onCloseRequest(event));
        }
      };
      document.addEventListener("pointerdown", handler, false);
      return () => document.removeEventListener("pointerdown", handler, false);
    }
  }, [onCloseRequest]);

  return (
    <div className={clsx("popover", className)} ref={popoverRef} tabIndex={-1}>
      {children}
    </div>
  );
};
