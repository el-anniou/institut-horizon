import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

describe('configuration Cloudflare', () => {
  it('déclare les quatre tables principales', () => {
    const sql = readFileSync('migrations/0001_initial.sql', 'utf8')
    for (const table of ['admins', 'courses', 'applications', 'contact_messages']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
    }
  })
  it('inclut des données fictives pour les formations', () => {
    const sql = readFileSync('migrations/0002_seed.sql', 'utf8')
    expect(sql).toContain('Développement Web Full Stack')
    expect(sql).toContain('Anglais Professionnel')
  })
  it('configure le proxy API pour le développement', () => {
    expect(readFileSync('vite.config.ts', 'utf8')).toContain("'/api'")
  })
})
