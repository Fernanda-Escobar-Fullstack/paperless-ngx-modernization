import { UserRound } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { useAuth } from '../providers/AuthProvider'
import { getUserProfile } from '../services/auth'

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase() || 'U'
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return <div className="profile-field"><dt>{label}</dt><dd>{value}</dd></div>
}

export function ProfilePage() {
  const { name } = useAuth()
  const profile = getUserProfile()
  const fullName = profile.fullName || name
  return <div className="page-stack profile-page">
    <div className="page-header">
      <div><span className="eyebrow"><UserRound size={15}/> CUENTA</span><h1>Mi perfil</h1><p>Consulta la información asociada a tu usuario.</p></div>
    </div>

    <Card className="profile-hero">
      <span className="profile-avatar" aria-hidden="true">{initials(fullName)}</span>
      <div className="profile-identity">
        <span className="profile-kicker">Perfil de usuario</span>
        <h2>{fullName}</h2>
        {profile.username && <p>@{profile.username}</p>}
      </div>
      <span className="profile-session"><span aria-hidden="true"/>Sesión activa</span>
    </Card>

    <div className="profile-grid">
      <Card className="profile-info-card">
        <div className="card-header"><div><h2>Información personal</h2><p>Datos disponibles en tu sesión de identidad.</p></div><UserRound size={19} aria-hidden="true"/></div>
        <dl className="profile-fields">
          <ProfileField label="Nombre completo" value={fullName}/>
          <ProfileField label="Nombre" value={profile.firstName || 'No informado'}/>
          <ProfileField label="Apellido" value={profile.lastName || 'No informado'}/>
          <ProfileField label="Nombre de usuario" value={profile.username || 'No informado'}/>
          <ProfileField label="Correo electrónico" value={profile.email || 'No informado'}/>
        </dl>
      </Card>
    </div>
  </div>
}
