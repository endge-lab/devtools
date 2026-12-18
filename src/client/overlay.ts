/**
 * Подсветка выбранного элемента. Живёт в отдельном shadow root и существует только при активном инспекторе.
 */
export class InspectorOverlay {
  private readonly _host: HTMLElement
  private readonly _box: HTMLElement
  private readonly _label: HTMLElement
  private _lastKey = ''

  public constructor() {
    this._host = document.createElement('endge-devtools-overlay')
    this._host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block'
    const root = this._host.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = [
      '.box{position:fixed;box-sizing:border-box;border:2px solid #7c3aed;background:rgba(124,58,237,.12);display:none}',
      '.box.pinned{border-color:#0ea5e9;background:rgba(14,165,233,.12)}',
      '.box.nearest{border-style:dashed}',
      '.label{position:fixed;display:none;max-width:60vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'font:12px/18px ui-monospace,SFMono-Regular,Menlo,monospace;color:#fff;background:#4c1d95;padding:0 6px;border-radius:3px}',
      '.label.pinned{background:#0369a1}',
    ].join('')
    this._box = document.createElement('div')
    this._box.className = 'box'
    this._label = document.createElement('div')
    this._label.className = 'label'
    root.append(style, this._box, this._label)
    document.documentElement.append(this._host)
  }

  /**
   * Показывает рамку элемента; перерисовывает DOM только при изменении геометрии или подписи.
   */
  public show(rect: { left: number, top: number, width: number, height: number, bottom: number }, label: string, mode: 'hover' | 'pinned', exact: boolean): void {
    const key = `${mode}|${exact}|${label}|${rect.left}|${rect.top}|${rect.width}|${rect.height}`
    if (key === this._lastKey) {
      return
    }
    this._lastKey = key
    this._box.className = `box ${mode === 'pinned' ? 'pinned' : ''} ${exact ? '' : 'nearest'}`
    Object.assign(this._box.style, {
      display: 'block',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    })
    this._label.className = `label ${mode === 'pinned' ? 'pinned' : ''}`
    // Подпись — данные приложения: только textContent.
    this._label.textContent = exact ? label : `${label} (ближайшая граница)`
    Object.assign(this._label.style, {
      display: 'block',
      left: `${Math.max(0, rect.left)}px`,
      top: `${rect.top >= 20 ? rect.top - 20 : rect.bottom + 2}px`,
    })
  }

  public hide(): void {
    if (!this._lastKey) {
      return
    }
    this._lastKey = ''
    this._box.style.display = 'none'
    this._label.style.display = 'none'
  }

  public destroy(): void {
    this._host.remove()
  }
}
