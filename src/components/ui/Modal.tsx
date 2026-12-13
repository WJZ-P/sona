import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '@/styles/Modal.css'

/** 退场动画 0.2s，略留余量后强制卸载，避免 animationend 不触发时卡死 */
const CLOSE_ANIMATION_FALLBACK_MS = 400

const OVERLAY_CLASS = 'sona-modal-overlay'

/** 当前由 React 管理的弹窗遮罩节点 */
const liveOverlays = new Set<HTMLElement>()

/**
 * 客户端宿主 DOM 重建后的自愈
 *
 * 客户端启动阶段（例如游戏进行中重开客户端）宿主会把 body 内容整体重建一遍，效果等同
 * innerHTML 重新赋值：原节点被摘下，原位置换成一份外观相同、但没有任何事件监听、状态
 * 冻结的 HTML 副本。弹窗看得见却点不动，React 卸载时还会因为原节点已不在 body 里抛出
 * removeChild NotFoundError，副本就永远留在屏幕上。
 *
 * 这里删掉所有不受 React 管理的遮罩副本，再把真正的遮罩节点放回 body。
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

  // 直接拼进字符串：客户端日志文件只记录格式串，不记录 %s 参数
  console.warn(`[Sona][Modal] 检测到客户端重建页面：恢复弹窗 ${restored} 个，清理失效副本 ${removed} 个`)
}

export interface ModalProps {
  /** 是否显示 */
  open: boolean
  /** 关闭回调 */
  onClose: () => void
  /** 内容 */
  children: ReactNode
  /** 宽度，默认 680px */
  width?: number | string
  /** 高度，默认 520px */
  height?: number | string
  /** 点击遮罩是否关闭，默认 true */
  maskClosable?: boolean
  /** 是否显示关闭按钮，默认 true */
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

  // 控制挂载/卸载：open 为 true 时立即挂载，关闭时等动画结束再卸载
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
    } else if (mounted) {
      setClosing(true)
    }
  }, [open])

  // 监听退出动画结束后真正卸载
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
    // 兜底：动画没播（被客户端样式覆盖、reduced-motion、标签页不可见等）时
    // animationend 永远不会来，弹窗会一直停在屏幕上关不掉
    const fallbackTimer = window.setTimeout(finish, CLOSE_ANIMATION_FALLBACK_MS)
    return () => {
      overlay.removeEventListener('animationend', onEnd)
      window.clearTimeout(fallbackTimer)
    }
  }, [closing])

  /** 统一的关闭入口：同一次点击可能从多条路径进来，用时间窗去重 */
  const requestClose = useCallback(() => {
    const now = Date.now()
    if (now - lastCloseAtRef.current < 300) return
    lastCloseAtRef.current = now
    onClose()
  }, [onClose])

  // 关闭按钮：除 React 的 onClick 外，再挂一层原生捕获监听
  //
  // 客户端（尤其是"游戏中"界面）会在自己的层上处理点击，合成事件链路一旦被打断，
  // 只绑 onClick 的关闭按钮就会完全点不动。pointerdown 比 click 更早、更难被吞掉，
  // 两条路任意一条通就能关掉。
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

  // 点击被客户端图层拦截时的兜底转发
  //
  // 客户端在启动、切换界面或游戏中时，可能有透明图层盖在弹窗上面：弹窗看得见，
  // 但点击全部落在那一层，「关闭」「知道了」等按钮都点不动。window 的捕获阶段是所有点击的
  // 第一站，不受遮挡影响：如果点击位置在弹窗内、事件目标却不在弹窗里，就找出该位置下属于
  // 弹窗的按钮并替它触发点击，同时记录拦截者便于排查。
  useEffect(() => {
    if (!mounted || closing) return

    const handlePointerDown = (e: PointerEvent) => {
      const overlay = overlayRef.current
      const dialog = dialogRef.current
      if (!overlay || !dialog || !(e.target instanceof Node)) return
      // 正常情况：点击确实落在弹窗里，交给原有的事件处理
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
      // 直接拼进字符串：客户端日志文件只记录格式串，不记录 %s 参数
      console.warn(`[Sona][Modal] 点击被客户端图层拦截：${blocker}${button ? '，已转发给弹窗按钮' : ''}`)

      if (!button || !dialog.contains(button)) return
      e.preventDefault()
      e.stopPropagation()

      // 这次按下随后产生的 click 仍会发给拦截的图层，吞掉它，避免误触客户端里被盖住的元素。
      // 不能用 once：下面的 button.click() 会先派发一次落在弹窗内的合成 click，
      // once 会让监听器在那次就被移除，真正的 click 就拦不住了。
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

  // 宿主 DOM 重建时把弹窗放回去，见 recoverModalOverlays
  //
  // 用 layout effect 登记：遮罩一进 DOM 就在册，其他弹窗的自愈逻辑不会把它误当成副本删掉。
  // 只观察 html / body 的直接子节点，开销很小；body 整个被替换时 html 那一层也能收到变动。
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

  // ESC 关闭
  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open, requestClose])

  // 🪄 Sona 音乐星光粒子效果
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

  // 打开时阻止背景滚动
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
        {/* Canvas 粒子背景 */}
        <canvas
          ref={canvasRef}
          className="sona-modal-particle-canvas"
        />
        {/* 关闭按钮（悬浮右上角） */}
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
    // 挂到 body，避免 #sona-root 的低层级 stacking context 被客户端透明层盖住，
    // 出现弹窗可见但关闭按钮无法接收点击的情况。
    document.body,
  )
}
