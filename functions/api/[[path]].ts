type Env = {
  DB: D1Database
  ADMIN_EMAIL?: string
  ADMIN_PASSWORD_PBKDF2?: string
  SESSION_SECRET?: string
}

const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } })

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')

const bytesFromHex = (value: string) => Uint8Array.from(value.match(/.{1,2}/g)?.map(v => parseInt(v, 16)) || [])

async function pbkdf2(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as any, iterations }, key, 256)
  return hex(bits)
}

function signBase(value: string) {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function signToken(email: string, secret: string) {
  const payload = signBase(JSON.stringify({ email, exp: Date.now() + 8 * 60 * 60 * 1000 }))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return `${payload}.${hex(signature)}`
}

async function verifyToken(token: string, secret: string) {
  const [payload, signature] = token.split('.')
  if (!payload || !signature) return null
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const valid = await crypto.subtle.verify('HMAC', key, bytesFromHex(signature), new TextEncoder().encode(payload))
  if (!valid) return null
  const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
  if (decoded.exp < Date.now()) return null
  return decoded.email as string
}

function cookieToken(request: Request) {
  return request.headers.get('Cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith('ih_session='))?.slice(11)
}

async function requireAdmin(request: Request, env: Env) {
  if (!env.SESSION_SECRET) return null
  if (['POST','PUT','PATCH','DELETE'].includes(request.method)) {
    const origin = request.headers.get('Origin')
    if (origin) {
      const requestOrigin = new URL(request.url).origin
      if (origin !== requestOrigin) return null
    }
  }
  const token = cookieToken(request)
  if (!token) return null
  return await verifyToken(token, env.SESSION_SECRET)
}

function text(value: unknown, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

const loginAttempts = new Map<string, { count: number; until: number }>()

async function ensureLocalSchema(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      short_description TEXT NOT NULL,
      description TEXT NOT NULL,
      objectives TEXT NOT NULL DEFAULT '',
      program TEXT NOT NULL DEFAULT '',
      duration TEXT NOT NULL,
      price INTEGER NOT NULL CHECK (price >= 0),
      category TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      admission TEXT NOT NULL DEFAULT '',
      visible INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      education_level TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS contact_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      treated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
  ])
  const countRow = await db.prepare('SELECT COUNT(*) AS count FROM courses').first()
  if (!countRow || Number((countRow as { count: number }).count) === 0) {
    await db.prepare(`INSERT OR IGNORE INTO courses (name,slug,short_description,description,objectives,program,duration,price,category,image_url,admission) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind('Développement Web Full Stack','developpement-web-full-stack','Créer des applications web modernes.','Formation complète pour concevoir des applications web sécurisées et responsives.','Maîtriser HTML, CSS et JavaScript\nConstruire une API\nDéployer une application','HTML & CSS\nJavaScript\nReact\nAPI et données\nProjet final','6 mois',650000,'Informatique','https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=900&q=85','Baccalauréat recommandé').run()
  }
}

export async function onRequest(context: any) {
  const { request, env } = context
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method

  if (method === 'OPTIONS') return new Response(null, { status: 204 })

  try {
    await ensureLocalSchema(env.DB)
    if (path === '/api/courses' && method === 'GET') {
      const result = await env.DB.prepare('SELECT * FROM courses WHERE visible = 1 ORDER BY id').all()
      return json({ courses: result.results })
    }

    if (path.startsWith('/api/courses/') && method === 'GET') {
      const slug = decodeURIComponent(path.split('/').pop() || '')
      const course = await env.DB.prepare('SELECT * FROM courses WHERE slug = ? AND visible = 1').bind(slug).first()
      return course ? json({ course }) : json({ error: 'Formation introuvable' }, 404)
    }

    if (path === '/api/applications' && method === 'POST') {
      if (request.headers.get('content-type')?.includes('application/json') !== true) return json({ error: 'Format JSON requis' }, 400)
      const body = await request.json()
      if (text(body.website)) return json({ error: 'Soumission invalide' }, 400)
      const firstName = text(body.first_name, 80)
      const lastName = text(body.last_name, 80)
      const phone = text(body.phone, 30)
      const email = text(body.email, 160).toLowerCase()
      const courseId = Number(body.course_id)
      const level = text(body.education_level, 100)
      const message = text(body.message, 1500)
      if (firstName.length < 2 || lastName.length < 2 || !/^.{8,30}$/.test(phone) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !Number.isInteger(courseId) || !level) {
        return json({ error: 'Veuillez vérifier tous les champs obligatoires.' }, 400)
      }
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
      const key = `app:${ip}:${email}`
      const attempts = loginAttempts.get(key)
      if (attempts?.until > Date.now()) return json({ error: 'Veuillez patienter avant une nouvelle soumission.' }, 429)
      const course = await env.DB.prepare('SELECT id FROM courses WHERE id = ? AND visible = 1').bind(courseId).first()
      if (!course) return json({ error: 'Formation invalide.' }, 400)
      await env.DB.prepare('INSERT INTO applications (course_id,first_name,last_name,phone,email,education_level,message) VALUES (?,?,?,?,?,?,?)')
        .bind(courseId, firstName, lastName, phone, email, level, message).run()
      loginAttempts.set(key, { count: 1, until: Date.now() + 60 * 1000 })
      return json({ message: 'Votre demande d’inscription a bien été enregistrée.' }, 201)
    }

    if (path === '/api/contact' && method === 'POST') {
      const body = await request.json()
      if (text(body.website)) return json({ error: 'Soumission invalide' }, 400)
      const name = text(body.name, 100), email = text(body.email, 160), subject = text(body.subject, 180), message = text(body.message, 2000), phone = text(body.phone, 30)
      if (name.length < 2 || subject.length < 2 || message.length < 10 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Veuillez vérifier les champs du formulaire.' }, 400)
      await env.DB.prepare('INSERT INTO contact_messages (name,email,phone,subject,message) VALUES (?,?,?,?,?)').bind(name, email, phone, subject, message).run()
      return json({ message: 'Votre message a bien été envoyé.' }, 201)
    }

    if (path === '/api/admin/login' && method === 'POST') {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
      const key = `login:${ip}`
      const attempts = loginAttempts.get(key)
      if (attempts?.until > Date.now()) return json({ error: 'Trop de tentatives. Réessayez plus tard.' }, 429)
      const body = await request.json()
      if (!env.ADMIN_PASSWORD_PBKDF2 || !env.SESSION_SECRET || !env.ADMIN_EMAIL) return json({ error: 'Administration non configurée.' }, 503)
      const configured = text(body.email).toLowerCase() === env.ADMIN_EMAIL.toLowerCase()
      const parts = env.ADMIN_PASSWORD_PBKDF2.split(':')
      const iterations = Number(parts[0])
      const salt = bytesFromHex(parts[1] || '')
      const expected = parts[2] || ''
      const actual = await pbkdf2(text(body.password), salt, iterations)
      let valid = actual.length === expected.length
      for (let i = 0; i < actual.length; i++) valid = valid && actual[i] === expected[i]
      if (!configured || !valid) {
        loginAttempts.set(key, { count: (attempts?.count || 0) + 1, until: Date.now() + (attempts && attempts.count >= 2 ? 15 * 60 * 1000 : 60 * 1000) })
        return json({ error: 'Identifiants incorrects.' }, 401)
      }
      const token = await signToken(env.ADMIN_EMAIL, env.SESSION_SECRET)
      loginAttempts.delete(key)
      return json({ authenticated: true }, 200, { 'Set-Cookie': `ih_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800` })
    }

    if (path === '/api/admin/logout' && method === 'POST') {
      return json({ authenticated: false }, 200, { 'Set-Cookie': 'ih_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' })
    }

    const adminEmail = await requireAdmin(request, env)
    if (!adminEmail) return json({ error: 'Authentification requise' }, 401)

    if (path === '/api/admin/me' && method === 'GET') return json({ email: adminEmail })

    if (path === '/api/admin/applications' && method === 'GET') {
      const result = await env.DB.prepare('SELECT a.*, c.name AS course_name FROM applications a JOIN courses c ON c.id=a.course_id ORDER BY a.created_at DESC').all()
      return json({ applications: result.results })
    }

    if (path.startsWith('/api/admin/applications/') && method === 'PATCH') {
      const id = Number(path.split('/').pop())
      const body = await request.json()
      if (!['new','processing','accepted','refused'].includes(body.status)) return json({ error: 'Statut invalide' }, 400)
      await env.DB.prepare('UPDATE applications SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(body.status, id).run()
      return json({ success: true })
    }

    if (path.startsWith('/api/admin/applications/') && method === 'DELETE') {
      const id = Number(path.split('/').pop())
      await env.DB.prepare('DELETE FROM applications WHERE id=?').bind(id).run()
      return json({ success: true })
    }

    if (path === '/api/admin/courses' && method === 'POST') {
      const body = await request.json()
      const fields = ['name','slug','short_description','description','duration','category'].map(k => text(body[k], k === 'description' ? 5000 : 500))
      if (fields.some(v => !v) || !Number.isInteger(Number(body.price))) return json({ error: 'Veuillez compléter les champs obligatoires.' }, 400)
      await env.DB.prepare('INSERT INTO courses (name,slug,short_description,description,objectives,program,duration,price,category,image_url,admission) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(body.name,body.slug,body.short_description,body.description,text(body.objectives,3000),text(body.program,3000),body.duration,Number(body.price),body.category,text(body.image_url,500),text(body.admission,1000)).run()
      const course = await env.DB.prepare('SELECT * FROM courses WHERE slug=?').bind(body.slug).first()
      return json({ course }, 201)
    }

    if (path.startsWith('/api/admin/courses/') && method === 'PUT') {
      const id = Number(path.split('/').pop()); const body = await request.json()
      await env.DB.prepare('UPDATE courses SET name=?,slug=?,short_description=?,description=?,objectives=?,program=?,duration=?,price=?,category=?,image_url=?,admission=?,visible=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
        .bind(body.name,body.slug,body.short_description,body.description,text(body.objectives),text(body.program),body.duration,Number(body.price),body.category,text(body.image_url),text(body.admission),body.visible?1:0,id).run()
      return json({ success: true })
    }

    if (path.startsWith('/api/admin/courses/') && method === 'DELETE') {
      const id = Number(path.split('/').pop())
      await env.DB.prepare('DELETE FROM courses WHERE id=?').bind(id).run()
      return json({ success: true })
    }

    if (path === '/api/admin/messages' && method === 'GET') {
      const result = await env.DB.prepare('SELECT * FROM contact_messages ORDER BY created_at DESC').all()
      return json({ messages: result.results })
    }

    return json({ error: 'Endpoint introuvable' }, 404)
  } catch (error) {
    console.error(error)
    return json({ error: 'Une erreur serveur est survenue.' }, 500)
  }
}
