import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '@/styles/Modal.css'

/** Exit animation is 0.2s; force unmount a little later to avoid getting stuck if animationend never fires */
const CLOSE_ANIMATION_FALLBACK_MS = 400

const OVERLAY_CLASS = 'sona-modal-overlay'

/** Modal overlay nodes currently managed by React */
const liveOverlays = new Set<HTMLElement>()

/**
 * Self-healing after the client host rebuilds the DOM
 *
 * During client startup (e.g. restarting the client mid-game), the host rebuilds the body contents as a whole,
 * equivalent to reassigning innerHTML: the original node is detached and replaced in place by an identical-
 * looking HTML copy with no event listeners and frozen state. The modal is visible but unclickable, and when
 * React unmounts it throws removeChild NotFoundError because the original node is no longer in body, so the
 * copy stays on screen forever.
 *
 * Here we remove every overlay copy not managed by React, then put the real overlay nodes back into body.
 */
function recoverModalOverlays() {
  const host = document.body
  if (!host) return

  let removed = 0
  document.querySelectorAll<HTMLElement>(`.${OVERLAY_CLASS}`).forEach((el) => {
    if (liveOverlays.has(el)) return
    el.remove()
    removed++
  })

  let restored = 0
  liveOverlays.forEach((el) => {
    if (el.isConnected) return
    host.appendChild(el)
    restored++
  })

  // Interpolate directly into the string: the client log file records only the format string, not %s args
  console.warn(`[Sona][Modal] Client page rebuild detected: restored ${restored} modal(s), cleaned up ${removed} stale copy(ies)`)
}

export interface ModalProps {
  /** Whether to show */
  open: boolean
  /** Close callback */
  onClose: () => void
  /** Content */
  children: ReactNode
  /** Width, default 680px */
  width?: number | string
  /** Height, default 520px */
  height?: number | string
  /** Whether clicking the overlay closes the modal, default true */
  maskClosable?: boolean
  /** Whether to show the close button, default true */
  closable?: boolean
}

export function Modal({
  open,
  onClose,
  children,
  width = 680,
  height = 520,
  maskClosable = true,
  closable = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const mouseDownOnOverlayRef = useRef(false)
  const lastCloseAtRef = useRef(0)
  const [mounted, setMounted] = useState(false)
  const [closing, setClosing] = useState(false)

  // Control mount/unmount: mount immediately when open is true; on close, wait for the animation to finish
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
    } else if (mounted) {
      setClosing(true)
    }
  }, [open])

  // Actually unmount after the exit animation ends
  useEffect(() => {
    if (!closing) return
    const overlay = overlayRef.current
    const finish = () => {
      setMounted(false)
      setClosing(false)
    }
    if (!overlay) {
      finish()
      return
    }
    const onEnd = (e: AnimationEvent) => {
      if (e.target === overlay) finish()
    }
    overlay.addEventListener('animationend', onEnd)
    // Fallback: if the animation does not play (overridden by client styles, reduced-motion, hidden tab, etc.),
    // animationend will never arrive and the modal would stay on screen and never close
    const fallbackTimer = window.setTimeout(finish, CLOSE_ANIMATION_FALLBACK_MS)
    return () => {
      overlay.removeEventListener('animationend', onEnd)
      window.clearTimeout(fallbackTimer)
    }
  }, [closing])

  /** Unified close entry point: a single click may come through multiple paths, so dedupe with a time window */
  const requestClose = useCallback(() => {
    const now = Date.now()
    if (now - lastCloseAtRef.current < 300) return
    lastCloseAtRef.current = now
    onClose()
  }, [onClose])

  // Close button: in addition to React's onClick, attach a native capture listener
  //
  // The client (especially the in-game screen) handles clicks on its own layer; if the synthetic event chain
  // is interrupted, a close button bound only to onClick becomes completely unclickable. pointerdown fires
  // earlier than click and is harder to swallow, so either path succeeding is enough to close.
  useEffect(() => {
    const btn = closeBtnRef.current
    if (!btn) return

    const handleNative = (e: Event) => {
      e.stopPropagation()
      requestClose()
    }

    btn.addEventListener('pointerdown', handleNative, true)
    btn.addEventListener('click', handleNative, true)
    return () => {
      btn.removeEventListener('pointerdown', handleNative, true)
      btn.removeEventListener('click', handleNative, true)
    }
  }, [requestClose, mounted, closable])

  // Fallback forwarding when clicks are intercepted by a client layer
  //
  // During client startup, screen transitions, or in-game, a transparent layer may cover the modal: the modal is
  // visible, but all clicks land on that layer and buttons like "Close" or "Got it" do not respond. The window
  // capture phase is the first stop for every click and is unaffected by covering layers: if the click position
  // is inside the modal but the event target is not, find the modal button at that position and trigger a click
  // on its behalf, while logging the blocker for troubleshooting.
  useEffect(() => {
    if (!mounted || closing) return

    const handlePointerDown = (e: PointerEvent) => {
      const overlay = overlayRef.current
      const dialog = dialogRef.current
      if (!overlay || !dialog || !(e.target instanceof Node)) return
      // Normal case: the click really landed inside the modal; let the existing handlers deal with it
      if (overlay.contains(e.target)) return

      const rect = dialog.getBoundingClientRect()
      const insideDialog = e.clientX >= rect.left && e.clientX <= rect.right
        && e.clientY >= rect.top && e.clientY <= rect.bottom
      if (!insideDialog) return

      const blocker = e.target instanceof Element
        ? `${e.target.tagName.toLowerCase()}${e.target.id ? `#${e.target.id}` : ''}.${String(e.target.className).trim().split(/\s+/).join('.')}`
        : String(e.target)
      const button = document.elementsFromPoint(e.clientX, e.clientY)
        .find((el) => dialog.contains(el))
        ?.closest<HTMLElement>('button, [role="button"]')
      // Interpolate directly into the string: the client log file records only the format string, not %s args
      console.warn(`[Sona][Modal] Click intercepted by client layer: ${blocker}${button ? ', forwarded to modal button' : ''}`)

      if (!button || !dialog.contains(button)) return
      e.preventDefault()
      e.stopPropagation()

      // The click that follows this press still goes to the intercepting layer; swallow it to avoid triggering
      // covered client elements by accident. Do not use once: the button.click() below dispatches a synthetic
      // click inside the modal first, and once would remove the listener then, letting the real click through.
      const swallowClick = (clickEvent: Event) => {
        if (clickEvent.target instanceof Node && overlay.contains(clickEvent.target)) return
        clickEvent.preventDefault()
        clickEvent.stopPropagation()
        window.removeEventListener('click', swallowClick, true)
      }
      window.addEventListener('click', swallowClick, true)
      window.setTimeout(() => window.removeEventListener('click', swallowClick, true), 800)

      if (button === closeBtnRef.current) {
        requestClose()
      } else {
        button.click()
      }
    }

    window.addEventListener('pointerdown', handlePointerDown, true)
    return () => window.removeEventListener('pointerdown', handlePointerDown, true)
  }, [mounted, closing, requestClose])

  // Put the modal back when the host DOM is rebuilt; see recoverModalOverlays
  //
  // Register in a layout effect: the overlay is registered as soon as it enters the DOM, so other modals'
  // self-healing logic will not mistake it for a copy and delete it. Only observe direct children of
  // html/body, which is cheap; when body is replaced entirely, the html level still sees the mutation.
  useLayoutEffect(() => {
    if (!mounted) return
    const overlay = overlayRef.current
    if (!overlay) return

    liveOverlays.add(overlay)
    const observer = new MutationObserver(() => {
      if (!overlay.isConnected) recoverModalOverlays()
    })
    observer.observe(document.documentElement, { childList: true })
    if (document.body) observer.observe(document.body, { childList: true })

    return () => {
      observer.disconnect()
      liveOverlays.delete(overlay)
    }
  }, [mounted])

  // Close on ESC
  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open, requestClose])

  // 🪄 Sona musical starlight particles effect
  useEffect(() => {
    if (!mounted || closing) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animationFrameId: number
    let initialized = false
    const particles: Array<{
      x: number; y: number; size: number;
      speedY: number; speedX: number; opacity: number; isGold: boolean
    }> = []

    const resizeCanvas = () => {
      const parent = canvas.parentElement
      if (parent) {
        const w = parent.offsetWidth
        const h = parent.offsetHeight
        if (w > 0 && h > 0) {
          canvas.width = w
          canvas.height = h
        }
      }
    }

    const initParticles = () => {
      if (initialized || canvas.width === 0 || canvas.height === 0) return
      initialized = true
      for (let i = 0; i < 80; i++) {
        particles.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          size: Math.random() * 1.5 + 0.5,
          speedY: Math.random() * 0.4 + 0.1,
          speedX: (Math.random() - 0.5) * 0.2,
          opacity: Math.random() * 0.3 + 0.1,
          isGold: Math.random() > 0.7,
        })
      }
    }

    const render = () => {
      if (!initialized) {
        resizeCanvas()
        initParticles()
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      particles.forEach((p) => {
        p.y -= p.speedY
        p.x += p.speedX
        p.opacity += (Math.random() - 0.5) * 0.02
        if (p.opacity < 0.1) p.opacity = 0.1
        if (p.opacity > 0.5) p.opacity = 0.5
        if (p.y < 0) {
          p.y = canvas.height
          p.x = Math.random() * canvas.width
        }
        if (p.isGold) {
          ctx.shadowBlur = 4
          ctx.shadowColor = `rgba(200, 170, 110, ${p.opacity})`
        } else {
          ctx.shadowBlur = 3
          ctx.shadowColor = `rgba(0, 180, 255, ${p.opacity * 0.8})`
        }
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        ctx.fillStyle = p.isGold
          ? `rgba(220, 190, 130, ${p.opacity})`
          : `rgba(80, 200, 255, ${p.opacity * 0.85})`
        ctx.fill()
      })
      ctx.shadowBlur = 0
      ctx.shadowColor = 'transparent'
      animationFrameId = requestAnimationFrame(render)
    }

    animationFrameId = requestAnimationFrame(render)
    window.addEventListener('resize', resizeCanvas)

    return () => {
      window.removeEventListener('resize', resizeCanvas)
      cancelAnimationFrame(animationFrameId)
    }
  }, [mounted, closing])

  // Prevent background scrolling while open
  useEffect(() => {
    if (mounted && !closing) {
      document.body.style.overflow = 'hidden'
    }
    if (!mounted) {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [mounted, closing])

  if (!mounted) return null

  const style = {
    width: typeof width === 'number' ? `${width}px` : width,
    height: typeof height === 'number' ? `${height}px` : height,
  }

  const overlayClass = `${OVERLAY_CLASS}${closing ? ' sona-modal-closing' : ''}`
  const dialogClass = `sona-modal-dialog${closing ? ' sona-modal-closing' : ''}`

  const handleOverlayMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    mouseDownOnOverlayRef.current = e.target === e.currentTarget
    e.stopPropagation()
  }

  const handleOverlayMouseUp = (e: MouseEvent<HTMLDivElement>) => {
    const shouldClose = maskClosable
      && mouseDownOnOverlayRef.current
      && e.target === e.currentTarget

    mouseDownOnOverlayRef.current = false
    e.stopPropagation()

    if (shouldClose) requestClose()
  }

  return createPortal(
    <div
      ref={overlayRef}
      className={overlayClass}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={handleOverlayMouseDown}
      onMouseUp={handleOverlayMouseUp}
    >
      <div
        ref={dialogRef}
        className={dialogClass}
        style={style}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Canvas particle background */}
        <canvas
          ref={canvasRef}
          className="sona-modal-particle-canvas"
        />
        {/* Close button (floating in the top-right corner) */}
        {closable && (
          <button ref={closeBtnRef} className="sona-modal-close" onClick={requestClose} title="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M1 1L13 13M13 1L1 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        )}
        {/* Body */}
        <div className="sona-modal-body">
          {children}
        </div>
      </div>
    </div>,
    // Mount on body to avoid #sona-root's low stacking context being covered by client transparent layers,
    // which would make the modal visible but its close button unable to receive clicks.
    document.body,
  )
}
