import { useEffect, useRef } from 'react'
import '@/styles/HomePage.css'
import sonaIcon from '@/../assets/Champie_Sona_profileicon.webp'
import { useI18n } from '@/i18n'

function ParticleCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animId = 0
    const particles: Array<{
      x: number; y: number
      vx: number; vy: number
      size: number; opacity: number
      life: number; maxLife: number
      isGold: boolean
    }> = []

    const resize = () => {
      const parent = canvas.parentElement
      if (parent) {
        canvas.width = parent.offsetWidth
        canvas.height = parent.offsetHeight
      }
    }

    const spawn = () => {
      const cx = canvas.width / 2
      const cy = canvas.height / 2
      const isGold = Math.random() > 0.35
      // Spawn near the edge of the circular avatar
      const angle = Math.random() * Math.PI * 2
      const radius = 30 + Math.random() * 20
      particles.push({
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
        vx: (Math.random() - 0.5) * 0.3,
        vy: -(Math.random() * 0.12 + 0.05),
        size: Math.random() * 1.8 + 0.5,
        opacity: 0,
        life: 0,
        maxLife: 50 + Math.random() * 50,
        isGold,
      })
    }

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      // Spawn 1 particle per frame
      if (particles.length < 80) {
        spawn()
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]
        p.life++
        p.x += p.vx
        p.y += p.vy
        // Slight horizontal drift
        p.vx += (Math.random() - 0.5) * 0.01
        // Slight upward acceleration (negative gravity, drifting lighter as it rises)
        p.vy -= 0.001

        // Fade in over the first 20%, fade out over the last 30%
        const progress = p.life / p.maxLife
        if (progress < 0.2) {
          p.opacity = (progress / 0.2) * 0.8
        } else if (progress > 0.7) {
          p.opacity = ((1 - progress) / 0.3) * 0.8
        }

        if (p.life >= p.maxLife) {
          particles.splice(i, 1)
          continue
        }

        if (p.isGold) {
          ctx.shadowBlur = 6
          ctx.shadowColor = `rgba(200, 170, 110, ${p.opacity})`
          ctx.fillStyle = `rgba(220, 190, 130, ${p.opacity})`
        } else {
          ctx.shadowBlur = 5
          ctx.shadowColor = `rgba(0, 180, 255, ${p.opacity * 0.8})`
          ctx.fillStyle = `rgba(100, 200, 255, ${p.opacity * 0.85})`
        }
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.shadowBlur = 0
      ctx.shadowColor = 'transparent'

      animId = requestAnimationFrame(render)
    }

    resize()
    window.addEventListener('resize', resize)
    animId = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(animId)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={canvasRef} className="sona-home-particle-canvas" />
}

export function HomePage() {
  const { t } = useI18n()

  return (
    <div className="sona-home">
      {/* SONA title */}
      <h1 className="sona-home-brand">
        <span className="sona-home-brand-text">SONA</span>
      </h1>

      {/* Avatar + particles */}
      <div className="sona-home-avatar-wrap">
        <ParticleCanvas />
        <div className="sona-home-avatar-glow" />
        <img
          className="sona-home-avatar"
          src={sonaIcon}
          alt="Sona"
          draggable={false}
        />
      </div>

      {/* Welcome message */}
      <div className="sona-home-welcome">
        <h2 className="sona-home-heading">{t('home.heading')}</h2>
        <p className="sona-home-subtitle">
          {t('home.subtitle')}
        </p>
      </div>

      {/* Sona quote */}
      <p className="sona-home-quote">
        {t('home.quote')}
        <br />
        &nbsp;{t('home.quoteAuthor')}
      </p>
    </div>
  )
}
