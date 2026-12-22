import { globalShortcut } from 'electron'
export class Shortcut {
  key = ''
  paused = false
  conflict = false
  constructor(private invoke: () => void) {}
  static valid(key: string) {
    return /^(Control|Command|Alt)\+Shift\+(Space|[A-Z])$/.test(key)
  }
  set(key: string) {
    if (!Shortcut.valid(key)) throw Error('Unsupported shortcut')
    if (key === this.key && globalShortcut.isRegistered(key)) {
      this.conflict = false
      return true
    }
    if (!globalShortcut.register(key, this.invoke)) {
      this.conflict = true
      return false
    }
    if (this.key && this.key !== key) globalShortcut.unregister(this.key)
    this.key = key
    this.paused = this.conflict = false
    return true
  }
  pause() {
    if (this.key) globalShortcut.unregister(this.key)
    this.paused = true
  }
}
