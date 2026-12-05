# FoxVTBlog.github.io

este es un proyecto personal y meramente para practicar y recordar algunas cosas que eh olvidado, así q no se tomen enserio esto lo que ven, pero si les intereso y quieren aprender pueden dejarme lo saber en los comentarios y agregaré comentarios y paso a paso describiendo el código para que tengan una referencia a futuro.

## Perfil

Cada perfil requiere un nombre de usuario único (3-24 letras minúsculas, números o guion bajo), género y fecha de nacimiento. La fecha de nacimiento se guarda en una tabla privada; la página pública muestra únicamente la edad calculada. Se puede elegir «Prefiero no indicarlo» para el género.

La biografía, estudios, trabajo, imágenes y personalización son opcionales. El perfil es público. Las publicaciones pueden ser públicas o limitarse a amistades; una amistad se forma cuando ambas personas se siguen. Los archivos adjuntos respetan la misma privacidad. El menú «Opciones» de la esquina superior reúne follows, amistades, notificaciones, configuración, cuenta y reglas de la plataforma.

El perfil tiene apartados para publicaciones, respuestas/comentarios e imágenes. La galería acepta imágenes JPEG, PNG, WebP o GIF de hasta 5 MB.

## Estilo visual

La interfaz usa una estética cyberpunk azul, con fondo generado en CSS y un icono de servidor en `public/server-icon.svg`. Reemplaza ese SVG para personalizar el icono.

## Base de datos

Antes de publicar esta versión, aplica en orden todas las migraciones de `supabase/migrations`. Las migraciones de perfil separan la fecha de nacimiento y crean la vista pública que calcula la edad. `20261205130000_social_settings.sql` añade follows, notificaciones, privacidad de publicaciones y almacenamiento privado de sus archivos adjuntos. `20261205150000_site_owner.sql` asigna la cuenta configurada como FoxKira64 y activa controles de moderación; ejecútala después de las anteriores.

## Spotify Edge Functions

Configura estos secretos en Supabase → Edge Functions → Secrets. No los guardes en el repositorio:

- `SPOTIFY_CLIENT_ID`
- `SPOTIFY_CLIENT_SECRET` (genera uno nuevo si el anterior estuvo en el código)
- `SPOTIFY_REDIRECT_URI` (debe coincidir exactamente con la URL registrada en Spotify; termina en `/functions/v1/spotify-callback`)
- `SITE_URL` (URL HTTPS del sitio web)

Después de guardar los secretos, despliega las funciones desde la raíz del proyecto con Supabase CLI: `supabase functions deploy`. La función `spotify-callback` debe permanecer con `verify_jwt = false` para que Spotify pueda completar la redirección OAuth.