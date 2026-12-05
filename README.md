# FoxVTBlog.github.io

este es un proyecto personal y meramente para practicar y recordar algunas cosas que eh olvidado, así q no se tomen enserio esto lo que ven, pero si les intereso y quieren aprender pueden dejarme lo saber en los comentarios y agregaré comentarios y paso a paso describiendo el código para que tengan una referencia a futuro.

## Perfil

Cada perfil requiere un nombre de usuario único (3-24 letras minúsculas, números o guion bajo), género y fecha de nacimiento. La fecha de nacimiento se guarda en una tabla privada; la página pública muestra únicamente la edad calculada. Se puede elegir «Prefiero no indicarlo» para el género.

La biografía, estudios, trabajo, imágenes y personalización son opcionales. Hasta que se implemente el sistema de amistades, estos datos del perfil son públicos. La edición aparece en una ventana emergente. El CSS personalizado acepta solo propiedades y valores permitidos, aplicados dentro de la sección del perfil.

El perfil tiene apartados para publicaciones, respuestas/comentarios e imágenes. La galería acepta imágenes JPEG, PNG, WebP o GIF de hasta 5 MB.

## Base de datos

Antes de publicar esta versión, aplica la migración `supabase/migrations/20261205101500_profile_core.sql` junto con las migraciones anteriores. La migración mueve las fechas de nacimiento existentes a la tabla privada y crea la vista pública que calcula la edad.

## Spotify Edge Functions

Configura estos secretos en Supabase → Edge Functions → Secrets. No los guardes en el repositorio:

- `SPOTIFY_CLIENT_ID`
- `SPOTIFY_CLIENT_SECRET` (genera uno nuevo si el anterior estuvo en el código)
- `SPOTIFY_REDIRECT_URI` (debe coincidir exactamente con la URL registrada en Spotify; termina en `/functions/v1/spotify-callback`)
- `SITE_URL` (URL HTTPS del sitio web)

Después de guardar los secretos, despliega las funciones desde la raíz del proyecto con Supabase CLI: `supabase functions deploy`. La función `spotify-callback` debe permanecer con `verify_jwt = false` para que Spotify pueda completar la redirección OAuth.