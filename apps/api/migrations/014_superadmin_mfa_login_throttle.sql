-- 0.15: segundo factor del superadmin y límite de intentos compartido entre instancias.
-- Solo añade columnas y una tabla; no modifica cuentas, contraseñas ni secretos existentes.

-- Alta de un autenticador nuevo para un superadmin que nunca confirmó un código. El secreto
-- pendiente va cifrado (AES-256-GCM, MFA_ENCRYPTION_KEY) y caduca a los 10 minutos.
ALTER TABLE auth_users ADD COLUMN mfa_pending_secret text;
ALTER TABLE auth_users ADD COLUMN mfa_pending_expires_at timestamptz;

-- Intentos de inicio de sesión fallidos, por IP real del cliente y cuenta (si existe). Es global
-- como auth_sessions: se consulta antes de saber la empresa. Se purga en el mantenimiento diario.
CREATE TABLE login_failures (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES auth_users(id),
  client_ip text NOT NULL CHECK (length(client_ip) BETWEEN 1 AND 64),
  failed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_ip ON login_failures(client_ip, failed_at);
CREATE INDEX login_failures_user_ip ON login_failures(user_id, client_ip, failed_at);
