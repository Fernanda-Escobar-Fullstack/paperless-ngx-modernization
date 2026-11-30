import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ThemeProvider, useTheme } from '../providers/ThemeProvider'

function Toggle() {
  const { theme, toggleTheme } = useTheme()
  return <button onClick={toggleTheme}>Tema: {theme}</button>
}

describe('Modo claro y oscuro', () => {
  it('permite alternar el tema', () => {
    render(<ThemeProvider><Toggle/></ThemeProvider>)
    const button = screen.getByRole('button')
    const before = button.textContent
    fireEvent.click(button)
    expect(button.textContent).not.toBe(before)
  })
})
