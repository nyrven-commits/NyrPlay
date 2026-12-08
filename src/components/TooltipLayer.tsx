import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';

type TooltipState = {
  text: string;
  rect: { top: number; left: number; width: number; height: number };
};

type TooltipPosition = {
  top: number;
  left: number;
  arrowLeft: number;
  side: 'top' | 'bottom';
};

const ICON_SELECTOR = '.material-symbols-outlined, .material-symbols-rounded, .material-symbols-filled, svg';

function isIconOnly(element: HTMLElement): boolean {
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(ICON_SELECTOR).forEach((node) => node.remove());
  return (clone.textContent || '').replace(/\s+/g, ' ').trim().length === 0;
}

function isInteractive(element: HTMLElement): boolean {
  return element.matches(
    'button, a[href], input, select, textarea, [role="button"], [role="slider"], [tabindex]:not([tabindex="-1"])'
  );
}

function adoptTitle(element: HTMLElement): string {
  const title = element.getAttribute('title');
  if (title && !element.dataset.tooltip) {
    element.dataset.tooltip = title;
    if (!element.getAttribute('aria-label') && isIconOnly(element)) {
      element.setAttribute('aria-label', title);
    }
  }
  if (title) element.removeAttribute('title');
  return element.dataset.tooltip || '';
}

function labelFor(element: HTMLElement): string {
  const adopted = adoptTitle(element);
  if (adopted) return adopted.trim();
  const ariaLabel = element.getAttribute('aria-label') || '';
  return ariaLabel && isInteractive(element) && isIconOnly(element) ? ariaLabel.trim() : '';
}

function findTrigger(target: EventTarget | null): HTMLElement | null {
  let node = target instanceof Element ? target : null;
  while (node) {
    if (node instanceof HTMLElement) {
      const label = labelFor(node);
      if (label) return node;
    }
    node = node.parentElement;
  }
  return null;
}

function promoteTitles(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[title]').forEach((element) => {
    if (element instanceof HTMLElement) adoptTitle(element);
  });
}

export const TooltipLayer: React.FC = () => {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [position, setPosition] = useState<TooltipPosition | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let activeElement: HTMLElement | null = null;
    let showTimer = 0;

    const hide = () => {
      window.clearTimeout(showTimer);
      activeElement = null;
      setTip(null);
      setPosition(null);
    };

    const show = (element: HTMLElement, delay: number) => {
      if (activeElement === element && delay === 0) return;
      window.clearTimeout(showTimer);
      activeElement = element;
      showTimer = window.setTimeout(() => {
        if (activeElement !== element || !element.isConnected) return;
        const text = labelFor(element);
        if (!text) return;
        const rect = element.getBoundingClientRect();
        if (rect.width < 2 && rect.height < 2) return;
        setPosition(null);
        setTip({
          text,
          rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
        });
      }, delay);
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const trigger = findTrigger(event.target);
      if (!trigger) {
        if (activeElement) hide();
        return;
      }
      if (trigger === activeElement) return;
      show(trigger, 1500);
    };

    const onPointerOut = (event: PointerEvent) => {
      if (!activeElement) return;
      const related = event.relatedTarget as Node | null;
      if (related && activeElement.contains(related)) return;
      hide();
    };

    const onFocusIn = (event: FocusEvent) => {
      const trigger = findTrigger(event.target);
      if (trigger && trigger.matches(':focus-visible')) {
        show(trigger, 450);
      }
    };

    const onFocusOut = (event: FocusEvent) => {
      const related = event.relatedTarget as Node | null;
      if (activeElement && related && activeElement.contains(related)) return;
      hide();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };

    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        if (record.type === 'attributes' && record.target instanceof HTMLElement) {
          adoptTitle(record.target);
          return;
        }
        record.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) {
            adoptTitle(node);
            promoteTitles(node);
          }
        });
      });
    });

    promoteTitles(document);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['title'],
    });

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);

    return () => {
      window.clearTimeout(showTimer);
      observer.disconnect();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return;
    const element = tipRef.current;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const margin = 10;
    const edge = 8;

    let side: 'top' | 'bottom' = 'top';
    let top = tip.rect.top - height - margin;
    if (top < edge) {
      side = 'bottom';
      top = tip.rect.top + tip.rect.height + margin;
    }
    if (top + height > window.innerHeight - edge) {
      top = Math.max(edge, window.innerHeight - height - edge);
    }

    const anchor = tip.rect.left + tip.rect.width / 2;
    const left = Math.min(
      Math.max(edge, anchor - width / 2),
      Math.max(edge, window.innerWidth - width - edge)
    );
    const arrowLeft = Math.min(Math.max(10, anchor - left - 4), Math.max(10, width - 18));

    setPosition({ top, left, arrowLeft, side });
  }, [tip]);

  return (
    <AnimatePresence>
      {tip && (
        <motion.div
          ref={tipRef}
          role="tooltip"
          data-placement={position?.side || 'top'}
          initial={{ opacity: 0, y: position?.side === 'bottom' ? -4 : 4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 0.97 }}
          transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
          className="nyr-tooltip"
          style={{
            top: position?.top ?? -9999,
            left: position?.left ?? -9999,
            visibility: position ? 'visible' : 'hidden',
          }}
        >
          <span className="nyr-tooltip-dot" aria-hidden="true" />
          <span className="nyr-tooltip-text">{tip.text}</span>
          <span
            className="nyr-tooltip-arrow"
            style={{ left: position?.arrowLeft ?? 12 }}
            aria-hidden="true"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
};
