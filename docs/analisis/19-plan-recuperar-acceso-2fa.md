# 19 · Recuperar el acceso cuando se pierde el segundo factor

Fecha: 2026-12-09 · Estado: **implementado** (partes B y C); la parte A ya estaba en producción.

## 1. De dónde sale este documento

El pedido fue sacar el código de 2FA del formulario de acceso a una pantalla aparte y resolver cómo
recupera el acceso quien lo pierde. La primera versión de este plan se escribió leyendo una rama
atrasada y daba por pendiente algo que `main` ya tenía. Lo que vale es esto:

| Pedido | Estado al empezar | Dónde |
|---|---|---|
| El código en una pantalla aparte, solo para quien tiene 2FA | **Ya en producción** desde el 2026-11-26 | `LoginMfaStep.tsx`, commit `7cbbe1ec` |
| Activar con QR | **Ya en producción** | `AccountSecurityDialog.tsx` |
| Recuperar el acceso sin teléfono ni códigos | **No existía** | este trabajo |
| Que el código no dependa del rol de la cuenta | **Hueco** | este trabajo |

## 2. Qué dicen las buenas prácticas

- **Pantalla propia después de la contraseña**, con las alternativas a la vista (WorkOS, LogRocket).
- **Códigos de recuperación de un solo uso al activar** (OWASP, que no detalla formato ni guardado);
  mostrarlos una vez y dejar descargarlos es recomendación de guías de UX, no de OWASP.
- **Recuperar el segundo factor no puede ser más débil que el segundo factor.** OWASP dice que no
  hay una única mejor forma y lista: códigos de recuperación, más de un método, que otra persona de
  confianza responda por el usuario y soporte con verificación de identidad rigurosa.
- **No quitar el 2FA al restablecer la contraseña**: si un enlace por correo lo quita, la cuenta
  vale lo que vale el buzón (Twilio, Okta).
- **Tras un código fallido con contraseña correcta**, ofrecer otro método y avisar al dueño de la
  cuenta (OWASP).
- **Restablecer = borrar la configuración y volver a activar**, cerrando sesiones y dispositivos de
  confianza (Auth0, OpenVPN). HubSpot exige que otro administrador apruebe.
- Ninguna fuente fija un tiempo de espera estándar para un auto-restablecimiento.

## 3. Parte A: acceso en dos pasos (ya estaba)

El formulario pide correo y contraseña a todos. Si la cuenta tiene 2FA, `POST /api/auth/login`
responde 403 con `code: "mfa_required"` y aparece «Confirma que eres tú»; el frontend reenvía las
mismas credenciales con el código. No se cambió por un reto guardado en el servidor: lo que hay
funciona, y el cambio pedía una migración y una ruta pública más por una ganancia chica.

Lo único que se le sumó es el plegable **«¿No tienes tu teléfono ni tus códigos?»**, que dice a
quién acudir. Sin él la pantalla era un callejón.

## 4. Parte B: recuperar el acceso (implementado)

Escalera, de lo más simple a lo último:

1. **Código de recuperación**, en la pantalla del código (ya estaba).
2. **Otro administrador lo restablece.** Configuración → Usuarios → «Restablecer verificación en dos
   pasos» en la fila de quien la tiene activa. `POST /api/users/{id}/reset-mfa` pide el permiso
   `users.manage`, la contraseña de quien lo hace y, si tiene 2FA, su propio código; no se puede
   usar sobre uno mismo y tiene su propio límite de intentos.
3. **Administrador único: lo restablece el operador de plataforma.** Apartado «Acceso» del negocio
   en el panel (`/platform`). El operador confirma antes la identidad por otro canal y vuelve a
   escribir su contraseña del panel.
4. **No se hizo, a propósito: auto-restablecer con un enlace al correo.** La contraseña ya se
   recupera por correo; si el 2FA también, quien controle el buzón controla la cuenta.

Todo restablecimiento (`modules/auth/mfa_reset.py`) borra el segundo factor y sus códigos, cierra
todas las sesiones y dispositivos de esa cuenta, deja una línea en el log del servidor con quién lo
hizo y avisa por correo a los administradores del negocio. El restablecimiento no depende del
correo (puede no estar configurado): la respuesta dice si el aviso salió y la pantalla lo muestra
como advertencia cuando no.

## 5. Parte C: el segundo factor manda sobre el rol (implementado)

El login pedía el código solo si la cuenta era administradora **hoy**. Ahora lo decide tener el 2FA
activo, en el login y en el acceso con PIN. Y a quien lo tiene activo no se le puede bajar el rol:
primero se le restablece, con la confirmación y el aviso de la parte B. Así solo las cuentas
administradoras tienen 2FA, que son las únicas que pueden verlo y quitarlo.

## 6. Parte D: que los códigos de recuperación no se pierdan (implementado)

La mejor recuperación es la que no hace falta. Los códigos se mostraban una sola vez y solo se
podían copiar a mano; nada avisaba que se estaban acabando.

- Al activar, los códigos se pueden **copiar** y **descargar** como archivo de texto.
- En Acceso y seguridad, con 2 o menos disponibles, un aviso dice cuántos quedan y cómo conseguir
  nuevos. El umbral es 2 porque rehacer la verificación sin teléfono gasta dos: uno para entrar y
  otro para desactivarla.
- Al entrar con un código de recuperación, un aviso dice cuántos quedan y cómo rehacer la
  verificación con el teléfono nuevo.

## 7. Lo que queda fuera

- **Generar códigos de recuperación nuevos sin desactivar.** Hoy se consiguen desactivando y
  volviendo a activar. Una ruta propia tendría que sumarse a `SELF_SERVICE_ROUTES`, lista que por
  regla del repo solo se achica: queda a decisión del dueño.
- **Correo al dueño de la cuenta cuando falla el código con la contraseña correcta** (lo sugiere
  OWASP). Mandar correo dentro del pedido de login lo hace depender del servidor de correo.
- **2FA para el login del panel de plataforma.** El panel ya podía dar el acceso directo a la base
  de un negocio, así que restablecer un 2FA no le agrega alcance; aun así es el eslabón a reforzar.

## Fuentes

- [OWASP · Multifactor Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html)
- [OWASP · Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [OWASP WSTG · Testing Multi-Factor Authentication](https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/04-Authentication_Testing/11-Testing_Multi-Factor_Authentication)
- [WorkOS · UX best practices for MFA](https://workos.com/blog/ux-best-practices-for-mfa)
- [LogRocket · Creating a painless 2FA user flow](https://blog.logrocket.com/ux-design/creating-painless-2fa-user-flow)
- [Twilio · Best practices for MFA account recovery](https://twilio.com/en-us/blog/best-practices-multi-factor-authentication-mfa-account-recovery)
- [Okta · Building MFA](https://www.okta.com/en-se/resources/whitepapers/building-mfa/)
- [Auth0 · Reset user MFA and recovery codes](https://auth0.com/docs/mfa/reset-user-mfa)
- [HubSpot · Reset your two-factor authentication](https://knowledge.hubspot.com/account-security/reset-your-two-factor-authentication)
- [OpenVPN · Reset 2FA for a user](https://openvpn.net/cloud-docs/owner/authentication/multi-factor-authentication--mfa-/resetting-two-factor-authentication-for-a-user.html)
