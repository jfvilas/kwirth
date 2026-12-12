import { WordmasterChannel } from './WordmasterChannel'

declare global {
    interface Window { __kwirth_plugins__: Record<string, unknown> }
}

if (!window.__kwirth_plugins__) window.__kwirth_plugins__ = {}
window.__kwirth_plugins__['wordmaster'] = WordmasterChannel
