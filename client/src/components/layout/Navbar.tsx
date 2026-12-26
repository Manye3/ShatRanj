import { toast } from 'sonner'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { LogOut, Menu, X } from 'lucide-react'
import { useState, useEffect, useRef } from 'react'

export default function Navbar() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const navigation = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !navigation.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      toggle.current?.focus()
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  const handleLogout = async () => {
    try { await logout(); navigate('/') }
    catch { toast.error('Sign out failed. Please retry.') }
  }
  const links = [['/play-ai','Practice'], ['/lobby','Play Online'], ['/review','Review'], ['/training','Training']]
  if (user) links.push(['/profile/' + encodeURIComponent(user.username), 'Profile'])
  return (
    <nav ref={navigation} aria-label="Main" className="fixed top-0 inset-x-0 z-50 h-16 bg-dark-bg/95 backdrop-blur-sm border-b border-dark-border">
      <div className="max-w-[1200px] mx-auto h-full px-5 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2" onClick={() => setOpen(false)}>
          <span aria-hidden="true" className="text-[2rem] text-gold-light">♞</span>
          <span className="display text-[1.65rem]">ShatRanj</span>
        </Link>
        <button ref={toggle} aria-label="Navigation menu" aria-controls="navigation-links" aria-expanded={open}
          className="lg:hidden p-2 text-stone-200" onClick={e => { e.currentTarget.focus(); setOpen(value => !value) }}>
          {open ? <X size={22}/> : <Menu size={22}/>}
        </button>
        <div id="navigation-links" className={(open ? 'flex' : 'hidden') + ' absolute left-0 top-full w-full lg:static lg:w-auto lg:flex flex-col lg:flex-row lg:items-center gap-2 lg:gap-6 bg-dark-bg lg:bg-transparent p-5 lg:p-0 shadow-lg lg:shadow-none text-sm'}>
          {links.map(([path, title]) =>
            <NavLink key={path} to={path} onClick={() => setOpen(false)}
              className={({isActive}) => 'py-2 hover:text-gold-light ' + (isActive ? 'text-gold-light' : 'text-stone-300')}>{title}</NavLink>)}
          {user ? <div className="flex items-center justify-between gap-3">
            <span className="max-w-[12rem] lg:max-w-[7rem] xl:max-w-[15rem] truncate">{user.username}</span>
            <span className="text-gold-light font-mono">{user.rating}</span>
            <button aria-label="Logout" onClick={handleLogout} className="p-2 text-gray-300 hover:text-red-400" title="Logout">
              <LogOut size={17} />
            </button>
          </div> : <Link to="/login" onClick={() => setOpen(false)} className="action !py-2 text-gold-light">Login</Link>}
        </div>
      </div>
    </nav>
  )
}
