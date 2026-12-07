import { Fragment, type ReactNode } from 'react'
import { Modal } from '@/components/ui/Modal'
import { SonaButton } from '@/components/ui/SonaButton'
import { useI18n } from '@/i18n'
import type { ChangelogEntry } from '@/lib/changelog'
import '@/styles/UpdateNotesModal.css'

export interface UpdateNotesModalProps {
  open: boolean
  onClose: () => void
  previousVersion: string
  currentVersion: string
  /** 是否由热更新完成（否则是用户手动安装的新版本）。 */
  autoUpdated: boolean
  entries: ChangelogEntry[]
}

export function UpdateNotesModal({
  open,
  onClose,
  previousVersion,
  currentVersion,
  autoUpdated,
  entries,
}: UpdateNotesModalProps) {
  const { t } = useI18n()

  return (
    // 高度随内容变化：内容少时是紧凑的确认弹窗，内容多时只有更新列表区域滚动
    <Modal open={open} onClose={onClose} width={520} height="auto">
      <div className="sona-update-notes-modal">
        <div className="sona-update-notes-header">
          <h2>{t(autoUpdated ? 'updateNotes.titleAuto' : 'updateNotes.title', { version: currentVersion })}</h2>
          <p>{t('updateNotes.subtitle', { from: previousVersion, to: currentVersion })}</p>
        </div>

        <div className="sona-update-notes-body">
          {entries.length === 0 ? (
            <p className="sona-update-notes-empty">{t('updateNotes.empty')}</p>
          ) : (
            entries.map((entry) => (
              <section key={entry.version} className="sona-update-notes-version">
                <h3>
                  v{entry.version}
                  {entry.date && <span>{entry.date}</span>}
                </h3>
                <ChangelogMarkdown text={entry.body} />
              </section>
            ))
          )}
        </div>

        <div className="sona-update-notes-footer">
          <SonaButton onClick={onClose}>{t('updateNotes.ok')}</SonaButton>
        </div>
      </div>
    </Modal>
  )
}

// ==================== 轻量 markdown（只覆盖 CHANGELOG 用到的语法） ====================

interface ListItem {
  text: string
  children: string[]
}

type Block =
  | { type: 'heading'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: ListItem[] }

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = []
  let list: ListItem[] | null = null

  const closeList = () => {
    if (list) blocks.push({ type: 'list', items: list })
    list = null
  }

  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\s+$/, '')
    if (!line.trim()) {
      closeList()
      continue
    }

    const nested = line.match(/^\s{2,}[-*]\s+(.*)$/)
    if (nested && list && list.length > 0) {
      list[list.length - 1].children.push(nested[1])
      continue
    }

    const item = line.match(/^[-*]\s+(.*)$/)
    if (item) {
      list ??= []
      list.push({ text: item[1], children: [] })
      continue
    }

    closeList()
    const heading = line.match(/^#{3,6}\s+(.*)$/)
    if (heading) {
      blocks.push({ type: 'heading', text: heading[1] })
    } else if (line.startsWith('>')) {
      blocks.push({ type: 'quote', text: line.replace(/^>\s?/, '') })
    } else {
      blocks.push({ type: 'paragraph', text: line.trim() })
    }
  }
  closeList()
  return blocks
}

/** 行内语法：**粗体**、`代码`。用 React 元素渲染，不拼 HTML。 */
function renderInline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>
    }
    return <Fragment key={index}>{part}</Fragment>
  })
}

function ChangelogMarkdown({ text }: { text: string }) {
  return (
    <>
      {parseBlocks(text).map((block, index) => {
        switch (block.type) {
          case 'heading':
            return <h4 key={index}>{renderInline(block.text)}</h4>
          case 'quote':
            return <blockquote key={index}>{renderInline(block.text)}</blockquote>
          case 'paragraph':
            return <p key={index}>{renderInline(block.text)}</p>
          case 'list':
            return (
              <ul key={index}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    {renderInline(item.text)}
                    {item.children.length > 0 && (
                      <ul>
                        {item.children.map((child, childIndex) => (
                          <li key={childIndex}>{renderInline(child)}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )
        }
      })}
    </>
  )
}
