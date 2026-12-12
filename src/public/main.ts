import { API_V1, IApiErrorBody, IToday } from '../common/WordmasterTypes'

/*
    Wordmaster's public mobile SPA. Vanilla TypeScript: it runs outside Kwirth (no React, no MUI from the core) and
    has to be light on a phone. Everything it asks for is relative to the page, which is always served with its
    trailing slash (<root>/channel/wordmaster/).
    F3, step 1: the landing. The game board, the keyboard, the player's statistics and sharing come next.
*/

const app = document.getElementById('app') as HTMLElement

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
}

const getToday = async (): Promise<IToday | IApiErrorBody> => {
    const res = await fetch(`.${API_V1}/today`, { cache: 'no-store' })
    return await res.json() as IToday | IApiErrorBody
}

const renderLanding = async (): Promise<void> => {
    const landing = el('section', 'landing')
    const art = el('img')
    art.src = 'landing.svg'
    art.alt = app.dataset.title ?? 'Wordmaster'
    landing.appendChild(art)

    const subtitle = el('p', 'game-of-the-day', 'Guess the word of the day in six tries')
    landing.appendChild(subtitle)

    const play = el('button', 'primary', 'PLAY')
    play.disabled = true
    landing.appendChild(play)
    app.replaceChildren(landing)

    try {
        const today = await getToday()
        if ('error' in today) {
            subtitle.textContent = today.message
            subtitle.classList.add('error')
            return
        }
        subtitle.textContent = `Game #${today.number} · ${today.length} letters, ${today.maxAttempts} tries`
        play.disabled = false
    }
    catch {
        subtitle.textContent = 'Wordmaster cannot be reached. Check your connection.'
        subtitle.classList.add('error')
    }
}

void renderLanding()
