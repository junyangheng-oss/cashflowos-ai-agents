// The shared card for the login / sign-up / forgot / reset screens.
export default function AuthCard({
  title,
  subtitle,
  children,
  wide,
}: {
  title: string
  subtitle?: React.ReactNode
  children: React.ReactNode
  wide?: boolean
}) {
  return (
    <div className="login-wrap">
      <div className={`login-card${wide ? ' wide' : ''}`}>
        <div className="brand" style={{ marginBottom: 14 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="logo-img" src="/icons/logo.png" alt="" aria-hidden="true" />
          <span className="brand-text">Smileage Dental<span className="tagline">smile at all ages</span></span>
        </div>
        <h1 className="ph" style={{ fontSize: 18 }}>{title}</h1>
        {subtitle ? <p className="cap" style={{ margin: '4px 0 16px' }}>{subtitle}</p> : <div style={{ height: 14 }} />}
        {children}
      </div>
    </div>
  )
}
