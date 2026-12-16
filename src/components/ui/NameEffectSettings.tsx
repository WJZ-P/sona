import { useEffect, useState, type CSSProperties } from 'react'
import { useI18n } from '@/i18n'
import { lcu } from '@/lib/lcu'
import { store } from '@/lib/store'
import {
  DEFAULT_NAME_EFFECT, NAME_EFFECT_MODES, nameEffectVariables, normalizeNameEffect, type NameEffectConfig,
} from '@/lib/features/beautify-client/name-effect-config'
import { SettingCard } from './SettingCard'
import { SonaSlider } from './SonaSlider'
import { SonaSwitch } from './SonaSwitch'

const palettes = [
  ['#c8aa6e', '#4a9eff'], ['#00ffdf', '#ff348d'], ['#a378ff', '#55eeff'],
  ['#ff4336', '#ffdb59'], ['#f690d6', '#fff1cf'], ['#95ff4a', '#00c0b9'],
]


export function NameEffectSettings() {
  const { t } = useI18n()
  const [effect, setEffect] = useState(() => {
    const saved = store.get('beautifySummonerNameEffect')
    return { ...normalizeNameEffect(saved), enabled: Boolean(saved.enabled) }
  })
  const [name, setName] = useState('')
  const [hoverMode, setHoverMode] = useState<NameEffectConfig['mode'] | null>(null)
  const previewMode = hoverMode ?? effect.mode
  const variables = nameEffectVariables(effect) as CSSProperties

  useEffect(() => {
    if (!effect.enabled) return
    let active = true
    lcu.getSummonerInfo().then((me) => {
      if (active) setName(me.gameName || me.displayName || '')
    }).catch(() => { /* keep the sample name while the client is loading */ })
    return () => { active = false }
  }, [effect.enabled])

  const update = (patch: Partial<NameEffectConfig>) => {
    const next = { ...effect, ...patch }
    setEffect(next)
    store.set('beautifySummonerNameEffect', next)
  }

  return (
    <>
      <SettingCard title={t('beautify.nameEffect.title')} description={t('beautify.nameEffect.description')}>
        <SonaSwitch checked={effect.enabled} onChange={(enabled) => update({ enabled })} />
      </SettingCard>
      {effect.enabled && (
        <SettingCard
          title={t('beautify.nameEffect.settingsTitle')}
          description={t('beautify.nameEffect.settingsDescription')}
          layout="stacked"
        >
          <div className="sona-name-effect-settings">
            <div className="sona-name-modes" role="group" aria-label={t('beautify.nameEffect.title')}>
              {NAME_EFFECT_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={effect.mode === mode}
                  onMouseEnter={() => setHoverMode(mode)}
                  onMouseLeave={() => setHoverMode(null)}
                  onFocus={() => setHoverMode(mode)}
                  onBlur={() => setHoverMode(null)}
                  onClick={() => update({ mode })}
                >
                  <span data-sona-name-gradient={mode} style={variables}>
                    {t(`beautify.nameEffect.${mode}`)}
                  </span>
                </button>
              ))}
            </div>
            <div className="sona-name-effect-preview-stage">
              <div className="sona-name-stage-header">
                {t('beautify.nameEffect.live')}
                <button type="button" onClick={() => update(DEFAULT_NAME_EFFECT)}>{t('common.reset')}</button>
              </div>
              <span
                className="sona-name-effect-preview"
                data-sona-name-gradient={previewMode}
                style={variables}
              >
                {name || t('beautify.nameEffect.preview')}
              </span>
              <div className="sona-name-palettes">
                {palettes.map(([startColor, endColor]) => (
                  <button
                    key={startColor}
                    type="button"
                    style={{ background: `linear-gradient(125deg, ${startColor}, ${endColor})` }}
                    aria-label={t('beautify.nameEffect.palette', { start: startColor, end: endColor })}
                    aria-pressed={effect.startColor === startColor && effect.endColor === endColor}
                    onClick={() => update({ startColor, endColor })}
                  />
                ))}
              </div>
            </div>
            <div className="sona-name-effect-controls">
              <div className="sona-name-effect-colors">
                {(['startColor', 'endColor'] as const).map((key) => (
                  <label key={key} className="sona-name-effect-color">
                    <span>{t(`beautify.nameEffect.${key}`)}</span>
                    <input type="color" value={effect[key]} onChange={(event) => update({ [key]: event.target.value })} />
                    <code>{effect[key]}</code>
                  </label>
                ))}
              </div>
              <SonaSlider label={t('beautify.nameEffect.angle')} value={effect.angle}
                min={0} max={360} step={5} unit="°" onChange={(angle) => update({ angle })} />
              <SonaSlider label={t('beautify.nameEffect.speed')} value={effect.speed}
                min={50} max={200} step={5} unit="%" onChange={(speed) => update({ speed })} />
              {effect.mode !== 'flow' && (
                <SonaSlider label={t(`beautify.nameEffect.${effect.mode}Power`)} value={effect.intensity}
                  min={0} max={100} step={5} unit="%" onChange={(intensity) => update({ intensity })} />
              )}
            </div>
          </div>
        </SettingCard>
      )}
    </>
  )
}
