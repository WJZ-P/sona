import { logger } from '@/index'
import { injector } from '@/lib/InjectorManager'

// ==================== Global particle cosmetic effect ====================

const GLOBAL_CANVAS_ID = 'sona-global-particle-canvas'

/** Cleanup function for the global particle animation */
let globalParticleAnimCleanup: (() => void) | null = null

/** Get the client main view host; particles must be mounted here to display correctly */
function getGlobalParticleHost(): HTMLElement | null {
  return document.getElementById('rcp-fe-viewport-root')
    ?? null
}

/**
 * Injection task: ensure the global particle canvas exists and is running
 * Must wait until the client main view host is ready before mounting, so the first launch
 * isn't covered by the loading/iframe layer
 */
function tryInjectGlobalParticle(): boolean {
  const host = getGlobalParticleHost()
  if (!host) return false

  const existing = document.getElementById(GLOBAL_CANVAS_ID)
  if (existing instanceof HTMLCanvasElement && existing.isConnected) return true

  // Clear out any leftover old animation first
  if (globalParticleAnimCleanup) {
    globalParticleAnimCleanup()
    globalParticleAnimCleanup = null
  }

  // Create and mount the canvas on the main view host
  const canvas = document.createElement('canvas')
  canvas.id = GLOBAL_CANVAS_ID
  canvas.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:821;'
  host.appendChild(canvas)

  const ctx = canvas.getContext('2d')
  if (!ctx) return false


  let animId = 0
  let initialized = false
  const particles: Array<{
    x: number; y: number; size: number
    speedY: number; speedX: number; opacity: number; isGold: boolean
  }> = []

  const resize = () => {
    canvas.width = window.innerWidth
    canvas.height = window.innerHeight
  }

  const initParticles = () => {
    if (initialized || canvas.width === 0) return
    initialized = true
    for (let i = 0; i < 300; i++) {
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
    if (!initialized) { resize(); initParticles() }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    for (const p of particles) {
      p.y -= p.speedY
      p.x += p.speedX
      p.opacity += (Math.random() - 0.5) * 0.02
      if (p.opacity < 0.1) p.opacity = 0.1
      if (p.opacity > 0.5) p.opacity = 0.5
      if (p.y < 0) { p.y = canvas.height; p.x = Math.random() * canvas.width }
      if (p.isGold) { ctx.shadowBlur = 4; ctx.shadowColor = `rgba(200, 170, 110, ${p.opacity})` }
      else { ctx.shadowBlur = 3; ctx.shadowColor = `rgba(0, 180, 255, ${p.opacity * 0.8})` }
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      ctx.fillStyle = p.isGold ? `rgba(220, 190, 130, ${p.opacity})` : `rgba(80, 200, 255, ${p.opacity * 0.85})`
      ctx.fill()
    }
    ctx.shadowBlur = 0
    ctx.shadowColor = 'transparent'
    animId = requestAnimationFrame(render)
  }

  resize()
  window.addEventListener('resize', resize)
  animId = requestAnimationFrame(render)

  globalParticleAnimCleanup = () => {
    cancelAnimationFrame(animId)
    window.removeEventListener('resize', resize)
    canvas.remove()
  }

  logger.info('Global particle canvas injected ✓')
  return true
}


let globalParticleRegistered = false

export function updateGlobalParticle(enabled: boolean) {
  if (enabled && !globalParticleRegistered) {
    injector.register(tryInjectGlobalParticle)
    globalParticleRegistered = true
    logger.info('Global particle effect enabled ✓')
  } else if (!enabled && globalParticleRegistered) {
    injector.unregister(tryInjectGlobalParticle)
    globalParticleRegistered = false
    if (globalParticleAnimCleanup) {
      globalParticleAnimCleanup()
      globalParticleAnimCleanup = null
    }
    logger.info('Global particle effect disabled')
  }
}
