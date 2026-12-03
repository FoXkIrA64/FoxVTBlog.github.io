import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://niqihswuoosrvphghihc.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
    "sb_publishable_5cmYdJXV6-6JPVwLxtRxpQ_E79tRx0U";
const SUPABASE_CONFIGURED =
    !SUPABASE_URL.includes("REEMPLAZA_") &&
    !SUPABASE_PUBLISHABLE_KEY.includes("REEMPLAZA_");

const byId = (id) => document.getElementById(id);
const authStatus = byId("auth-status");
const profileStatus = byId("profile-status");
const featuredStatus = byId("featured-status");
const wallStatus = byId("wall-status");
const fontFamilies = {
    "Arial": "Arial, sans-serif",
    "Georgia": "Georgia, serif",
    "Verdana": "Verdana, sans-serif",
    "Trebuchet MS": "'Trebuchet MS', sans-serif",
    "Courier New": "'Courier New', monospace",
};

if (!SUPABASE_CONFIGURED) {
    authStatus.textContent =
        "Configura SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY en public/app.js para activar el sitio.";
} else {
    const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    let currentUser = null;
    let currentProfile = null;
    let currentSpotifyProfile = null;
    let isSiteAdmin = false;
    let handledUserId;
    let spotifyPollUserId = null;
    let spotifyPollTimer = null;
    const refreshTimers = new Map();

    function safeHttpsUrl(value) {
        if (!value) return "";
        try {
            const url = new URL(value);
            return url.protocol === "https:" ? url.href : "";
        } catch {
            return "";
        }
    }

    function formatDate(value) {
        return value ? new Date(value).toLocaleString("es-MX") : "";
    }

    function userDisplayName(user = currentUser) {
        if (!user) return "Usuario";
        const profileName = user.id === currentUser?.id
            ? currentProfile?.display_name
            : null;
        const metadataName =
            user.user_metadata?.full_name || user.user_metadata?.name;
        return (profileName || metadataName || user.email || "Usuario").slice(0, 40);
    }

    function setImage(image, url) {
        const safeUrl = safeHttpsUrl(url);
        if (safeUrl) {
            image.src = safeUrl;
            image.hidden = false;
        } else {
            image.removeAttribute("src");
            image.hidden = true;
        }
    }

    function renderProfile() {
        const displayName = currentProfile?.display_name || userDisplayName();
        byId("profile-name").textContent = currentUser
            ? displayName
            : "Inicia sesión para ver tu perfil";
        byId("profile-bio").textContent =
            currentProfile?.bio || (currentUser ? "Agrega una descripción a tu perfil." : "");
        byId("profile-card").style.fontFamily =
            fontFamilies[currentProfile?.font] || fontFamilies.Arial;
        setImage(
            byId("profile-avatar"),
            currentProfile?.photo_url || currentUser?.user_metadata?.avatar_url,
        );
        setImage(byId("profile-background"), currentProfile?.background_url);

        const musicStatus = byId("music-status");
        const musicTrack = byId("music-track");
        const track = currentSpotifyProfile?.now_playing;
        if (track) {
            musicStatus.textContent = track.isPlaying
                ? "Escuchando ahora:"
                : "Última reproducción:";
            musicTrack.textContent = track.name + " — " + track.artists;
            const trackUrl = safeHttpsUrl(track.url);
            if (trackUrl && new URL(trackUrl).hostname === "open.spotify.com") {
                const link = document.createElement("a");
                link.href = trackUrl;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.textContent = musicTrack.textContent;
                musicTrack.replaceChildren(link);
            }
        } else {
            musicStatus.textContent = currentSpotifyProfile?.connected
                ? "Spotify conectado; no hay una canción reproduciéndose."
                : "Conecta Spotify para mostrar lo que estás escuchando.";
            musicTrack.textContent = "";
        }

        byId("profile-settings").hidden = !currentUser;
        byId("spotify-connect").hidden =
            !currentUser || Boolean(currentSpotifyProfile?.connected);
        byId("spotify-refresh").hidden =
            !currentUser || !currentSpotifyProfile?.connected;
        byId("spotify-disconnect").hidden =
            !currentUser || !currentSpotifyProfile?.connected;
    }

    function fillProfileForm() {
        byId("profile-name-input").value =
            currentProfile?.display_name || userDisplayName();
        byId("profile-bio-input").value = currentProfile?.bio || "";
        byId("avatar-url").value = currentProfile?.photo_url || "";
        byId("background-url").value = currentProfile?.background_url || "";
        byId("profile-font").value =
            fontFamilies[currentProfile?.font] ? currentProfile.font : "Arial";
    }

    async function ensureProfile(user) {
        const { data: existingProfile, error: readError } = await supabase
            .from("profiles")
            .select("*")
            .eq("id", user.id)
            .maybeSingle();
        if (readError) throw readError;
        if (existingProfile) return existingProfile;

        const name = (
            user.user_metadata?.full_name ||
            user.user_metadata?.name ||
            user.email ||
            "Usuario"
        ).slice(0, 40);
        const { data, error } = await supabase
            .from("profiles")
            .insert({
                id: user.id,
                display_name: name,
                bio: "",
                photo_url: safeHttpsUrl(user.user_metadata?.avatar_url),
                background_url: "",
                font: "Arial",
            })
            .select("*")
            .single();
        if (error) throw error;
        return data;
    }

    async function loadProfile() {
        if (!currentUser) {
            currentProfile = null;
            currentSpotifyProfile = null;
            renderProfile();
            return;
        }

        const [profileResult, spotifyResult] = await Promise.all([
            supabase.from("profiles").select("*").eq("id", currentUser.id).maybeSingle(),
            supabase.from("spotify_profiles")
                .select("connected, now_playing")
                .eq("user_id", currentUser.id)
                .maybeSingle(),
        ]);
        if (profileResult.error) throw profileResult.error;
        if (spotifyResult.error) throw spotifyResult.error;
        currentProfile = profileResult.data;
        currentSpotifyProfile = spotifyResult.data;
        renderProfile();
        syncSpotifyPolling();
    }

    async function loadProfiles(userIds) {
        const ids = [...new Set(userIds.filter(Boolean))];
        if (ids.length === 0) return new Map();
        const { data, error } = await supabase
            .from("profiles")
            .select("id, display_name, bio, photo_url, background_url, font")
            .in("id", ids);
        if (error) throw error;
        return new Map(data.map((profile) => [profile.id, profile]));
    }

    function makeProfileLink(userId, name) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "profile-link";
        link.textContent = name || "Usuario";
        link.addEventListener("click", () => openPublicProfile(userId));
        return link;
    }

    async function openPublicProfile(userId) {
        try {
            const [profileResult, spotifyResult] = await Promise.all([
                supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
                supabase.from("spotify_profiles")
                    .select("connected, now_playing")
                    .eq("user_id", userId)
                    .maybeSingle(),
            ]);
            if (profileResult.error) throw profileResult.error;
            if (spotifyResult.error) throw spotifyResult.error;
            if (!profileResult.data) return;

            const profile = profileResult.data;
            const spotify = spotifyResult.data;
            byId("public-profile-name").textContent = profile.display_name;
            byId("public-profile-bio").textContent = profile.bio || "";
            byId("public-profile-dialog").querySelector(".profile-card").style.fontFamily =
                fontFamilies[profile.font] || fontFamilies.Arial;
            setImage(byId("public-profile-avatar"), profile.photo_url);
            setImage(byId("public-profile-background"), profile.background_url);

            const track = spotify?.now_playing;
            byId("public-music-status").textContent = track
                ? (track.isPlaying ? "Escuchando ahora:" : "Última reproducción:")
                : (spotify?.connected ? "Spotify conectado; sin reproducción activa." : "");
            const trackText = byId("public-music-track");
            trackText.textContent = track ? track.name + " — " + track.artists : "";
            const trackUrl = track ? safeHttpsUrl(track.url) : "";
            if (trackUrl && new URL(trackUrl).hostname === "open.spotify.com") {
                const link = document.createElement("a");
                link.href = trackUrl;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.textContent = trackText.textContent;
                trackText.replaceChildren(link);
            }
            byId("public-profile-dialog").showModal();
        } catch (error) {
            wallStatus.textContent = "No se pudo abrir el perfil: " + error.message;
        }
    }

    function renderComments(container, comments, names) {
        container.textContent = "";
        if (comments.length === 0) {
            container.textContent = "Aún no hay comentarios.";
            return;
        }

        comments.forEach((comment) => {
            const item = document.createElement("article");
            item.className = "comment";
            const body = document.createElement("p");
            body.className = "comment-body";
            body.textContent = comment.body;
            const details = document.createElement("small");
            const author = names.get(comment.author_id);
            details.append(
                makeProfileLink(comment.author_id, author?.display_name),
                document.createTextNode(" · " + formatDate(comment.created_at)),
            );
            item.append(body, details);
            container.appendChild(item);
        });
    }

    async function addComment(table, values, field, button, status) {
        const body = field.value.trim();
        if (!currentUser || !body) return;

        button.disabled = true;
        try {
            const { error } = await supabase.from(table).insert(values(body));
            if (error) throw error;
            field.value = "";
            status.textContent = "Comentario publicado.";
        } catch (error) {
            status.textContent = "No se pudo publicar el comentario: " + error.message;
        } finally {
            button.disabled = !currentUser;
        }
    }

    function makeCommentForm(table, values) {
        const form = document.createElement("form");
        const label = document.createElement("label");
        const field = document.createElement("textarea");
        const button = document.createElement("button");
        const status = document.createElement("p");
        label.textContent = "Comentar";
        field.rows = 2;
        field.maxLength = 1000;
        field.required = true;
        field.disabled = !currentUser;
        button.type = "submit";
        button.textContent = "Enviar comentario";
        button.disabled = !currentUser;
        status.className = "status";
        status.setAttribute("aria-live", "polite");
        form.append(label, document.createElement("br"), field, document.createElement("br"), button);
        form.addEventListener("submit", (event) => {
            event.preventDefault();
            addComment(table, values, field, button, status);
        });
        return { form, status };
    }

    async function loadFeatured() {
        const { data: post, error: postError } = await supabase
            .from("featured_posts")
            .select("id, body, author_id, updated_at")
            .eq("id", "main")
            .maybeSingle();
        if (postError) throw postError;

        const article = byId("featured-post");
        article.textContent = "";
        const body = document.createElement("p");
        body.className = "post-body";
        const details = document.createElement("small");
        body.textContent = post?.body ||
            "Bienvenidos a la publicación principal de FoxKira64. Aquí se compartirán novedades y pensamientos; puedes dejar un comentario.";
        details.textContent = post
            ? "FoxKira64 · " + formatDate(post.updated_at)
            : "Publicación principal de FoxKira64";
        article.append(body, details);
        byId("featured-form").hidden = !isSiteAdmin;
        if (isSiteAdmin) {
            byId("featured-body").value = post?.body || body.textContent;
        }

        const { data: comments, error: commentsError } = await supabase
            .from("featured_comments")
            .select("id, author_id, body, created_at")
            .eq("featured_id", "main")
            .order("created_at", { ascending: true })
            .limit(200);
        if (commentsError) throw commentsError;
        const names = await loadProfiles(comments.map((comment) => comment.author_id));
        renderComments(byId("featured-comments"), comments, names);
        byId("featured-comment-body").disabled = !currentUser;
        byId("send-featured-comment").disabled = !currentUser;
    }

    async function loadWall() {
        const { data: posts, error: postsError } = await supabase
            .from("posts")
            .select("id, author_id, body, created_at")
            .order("created_at", { ascending: false })
            .limit(50);
        if (postsError) throw postsError;

        const postIds = posts.map((post) => post.id);
        let comments = [];
        if (postIds.length) {
            const { data, error } = await supabase
                .from("post_comments")
                .select("id, post_id, author_id, body, created_at")
                .in("post_id", postIds)
                .order("created_at", { ascending: true })
                .limit(1000);
            if (error) throw error;
            comments = data;
        }

        const names = await loadProfiles([
            ...posts.map((post) => post.author_id),
            ...comments.map((comment) => comment.author_id),
        ]);
        const commentsByPost = new Map();
        comments.forEach((comment) => {
            if (!commentsByPost.has(comment.post_id)) commentsByPost.set(comment.post_id, []);
            commentsByPost.get(comment.post_id).push(comment);
        });

        const container = byId("posts");
        container.textContent = "";
        if (posts.length === 0) {
            container.textContent = "Aún no hay publicaciones en el muro.";
            return;
        }

        posts.forEach((post) => {
            const article = document.createElement("article");
            article.className = "post";
            const heading = document.createElement("h3");
            heading.appendChild(
                makeProfileLink(post.author_id, names.get(post.author_id)?.display_name),
            );
            const body = document.createElement("p");
            body.className = "post-body";
            body.textContent = post.body;
            const date = document.createElement("small");
            date.textContent = formatDate(post.created_at);
            const commentsContainer = document.createElement("div");
            renderComments(commentsContainer, commentsByPost.get(post.id) || [], names);

            const { form, status } = makeCommentForm("post_comments", (commentBody) => ({
                post_id: post.id,
                author_id: currentUser.id,
                body: commentBody,
            }));
            article.append(heading, body, date, commentsContainer, status, form);
            container.appendChild(article);
        });
    }

    async function uploadProfileImage(file, kind) {
        if (!file) return "";
        const supportedTypes = {
            "image/jpeg": "jpg",
            "image/png": "png",
            "image/webp": "webp",
            "image/gif": "gif",
        };
        if (!supportedTypes[file.type] || file.size > 5 * 1024 * 1024) {
            throw new Error("Selecciona una imagen JPEG, PNG, WebP o GIF de hasta 5 MB.");
        }

        const path = `${currentUser.id}/${kind}-${crypto.randomUUID()}.${supportedTypes[file.type]}`;
        const { error } = await supabase.storage.from("profile-media").upload(path, file, {
            contentType: file.type,
            upsert: false,
        });
        if (error) throw error;
        return supabase.storage.from("profile-media").getPublicUrl(path).data.publicUrl;
    }

    async function refreshSpotify() {
        if (!currentUser) return;
        byId("music-status").textContent = "Consultando Spotify...";
        try {
            const { data, error } = await supabase.functions.invoke("spotify-now-playing", {
                body: {},
            });
            if (error) throw error;
            if (!data.connected) {
                byId("music-status").textContent = "Conecta Spotify para mostrar tu música.";
                return;
            }
            await loadProfile();
        } catch (error) {
            byId("music-status").textContent =
                "No se pudo actualizar Spotify: " + error.message;
        }
    }

    function syncSpotifyPolling() {
        const userId = currentUser && currentSpotifyProfile?.connected
            ? currentUser.id
            : null;
        if (userId === spotifyPollUserId) return;
        if (spotifyPollTimer) clearInterval(spotifyPollTimer);
        spotifyPollTimer = null;
        spotifyPollUserId = userId;
        if (userId) {
            refreshSpotify();
            spotifyPollTimer = setInterval(refreshSpotify, 60000);
        }
    }

    function scheduleRefresh(key, callback) {
        clearTimeout(refreshTimers.get(key));
        refreshTimers.set(key, setTimeout(() => {
            callback().catch((error) => {
                const status = key === "wall" ? wallStatus
                    : key === "featured" ? featuredStatus
                    : profileStatus;
                status.textContent = "No se pudo actualizar: " + error.message;
            });
        }, 200));
    }

    async function handleSession(user) {
        const userId = user?.id || null;
        if (userId === handledUserId) return;
        handledUserId = userId;
        if (spotifyPollTimer) clearInterval(spotifyPollTimer);
        spotifyPollTimer = null;
        spotifyPollUserId = null;
        currentUser = user;
        currentProfile = null;
        currentSpotifyProfile = null;
        isSiteAdmin = false;

        byId("login-google").hidden = Boolean(user);
        byId("login-github").hidden = Boolean(user);
        byId("logout").hidden = !user;
        byId("post-body").disabled = !user;
        byId("publish-post").disabled = !user;
        byId("featured-comment-body").disabled = !user;
        byId("send-featured-comment").disabled = !user;
        byId("profile-settings").hidden = !user;

        if (user) {
            byId("greeting").textContent =
                "Hola, " + (user.email || "usuario") + ".";
            authStatus.textContent = "Sesión iniciada.";
            try {
                currentProfile = await ensureProfile(user);
                fillProfileForm();
                const { data, error } = await supabase.rpc("is_site_admin");
                if (error) throw error;
                isSiteAdmin = data === true;
            } catch (error) {
                profileStatus.textContent = "No se pudo cargar el perfil: " + error.message;
            }
        } else {
            byId("greeting").textContent =
                "Inicia sesión para publicar, comentar y personalizar tu perfil.";
            authStatus.textContent = "No has iniciado sesión.";
            byId("profile-form").reset();
        }

        renderProfile();
        byId("featured-form").hidden = !isSiteAdmin;
        await Promise.all([
            loadProfile().catch((error) => {
                profileStatus.textContent = "No se pudo cargar el perfil: " + error.message;
            }),
            loadFeatured().catch((error) => {
                featuredStatus.textContent = "No se pudo cargar la publicación principal: " + error.message;
            }),
            loadWall().catch((error) => {
                wallStatus.textContent = "No se pudo cargar el muro: " + error.message;
            }),
        ]);
    }

    byId("login-google").disabled = false;
    byId("login-github").disabled = false;

    for (const [buttonId, provider] of [
        ["login-google", "google"],
        ["login-github", "github"],
    ]) {
        byId(buttonId).addEventListener("click", async () => {
            try {
                const { error } = await supabase.auth.signInWithOAuth({
                    provider,
                    options: {
                        redirectTo: window.location.origin + window.location.pathname,
                    },
                });
                if (error) authStatus.textContent = "Error al iniciar sesión: " + error.message;
            } catch (error) {
                authStatus.textContent = "Error al iniciar sesión: " + error.message;
            }
        });
    }

    byId("logout").addEventListener("click", async () => {
        const { error } = await supabase.auth.signOut();
        if (error) authStatus.textContent = "Error al cerrar sesión: " + error.message;
    });

    byId("profile-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!currentUser) return;

        const displayName = byId("profile-name-input").value.trim();
        const bio = byId("profile-bio-input").value.trim();
        const photoField = byId("avatar-url");
        const backgroundField = byId("background-url");
        const photoUrl = safeHttpsUrl(photoField.value.trim());
        const backgroundUrl = safeHttpsUrl(backgroundField.value.trim());
        if (!displayName || displayName.length > 40 || bio.length > 300 ||
            (photoField.value && !photoUrl) ||
            (backgroundField.value && !backgroundUrl)) {
            profileStatus.textContent =
                "Revisa el nombre, la descripción y que las URL de imágenes usen HTTPS.";
            return;
        }

        const button = byId("save-profile");
        button.disabled = true;
        profileStatus.textContent = "Guardando perfil...";
        try {
            const uploadedPhoto = await uploadProfileImage(byId("avatar-file").files[0], "avatar");
            const uploadedBackground =
                await uploadProfileImage(byId("background-file").files[0], "background");
            const { data, error } = await supabase.from("profiles").upsert({
                id: currentUser.id,
                display_name: displayName,
                bio,
                photo_url: uploadedPhoto || photoUrl,
                background_url: uploadedBackground || backgroundUrl,
                font: byId("profile-font").value,
                updated_at: new Date().toISOString(),
            }).select("*").single();
            if (error) throw error;

            currentProfile = data;
            byId("avatar-file").value = "";
            byId("background-file").value = "";
            renderProfile();
            profileStatus.textContent = "Perfil guardado.";
        } catch (error) {
            profileStatus.textContent = "No se pudo guardar el perfil: " + error.message;
        } finally {
            button.disabled = false;
        }
    });

    byId("post-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = byId("post-body").value.trim();
        if (!currentUser || !body) return;

        const button = byId("publish-post");
        button.disabled = true;
        try {
            const { error } = await supabase.from("posts").insert({
                author_id: currentUser.id,
                body,
            });
            if (error) throw error;
            byId("post-body").value = "";
            wallStatus.textContent = "Publicación guardada.";
            await loadWall();
        } catch (error) {
            wallStatus.textContent = "No se pudo publicar: " + error.message;
        } finally {
            button.disabled = !currentUser;
        }
    });

    byId("featured-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = byId("featured-body").value.trim();
        if (!currentUser || !isSiteAdmin || !body) return;

        const button = byId("save-featured");
        button.disabled = true;
        try {
            const { error } = await supabase.from("featured_posts").upsert({
                id: "main",
                author_id: currentUser.id,
                body,
                updated_at: new Date().toISOString(),
            });
            if (error) throw error;
            featuredStatus.textContent = "Publicación principal guardada.";
            await loadFeatured();
        } catch (error) {
            featuredStatus.textContent = "No se pudo guardar: " + error.message;
        } finally {
            button.disabled = !isSiteAdmin;
        }
    });

    byId("featured-comment-form").addEventListener("submit", (event) => {
        event.preventDefault();
        addComment(
            "featured_comments",
            (body) => ({
                featured_id: "main",
                author_id: currentUser.id,
                body,
            }),
            byId("featured-comment-body"),
            byId("send-featured-comment"),
            featuredStatus,
        );
    });

    byId("spotify-connect").addEventListener("click", async () => {
        try {
            const { data, error } = await supabase.functions.invoke("spotify-start", { body: {} });
            if (error) throw error;
            window.location.assign(data.authorizationUrl);
        } catch (error) {
            byId("music-status").textContent = "No se pudo conectar Spotify: " + error.message;
        }
    });
    byId("spotify-refresh").addEventListener("click", refreshSpotify);
    byId("spotify-disconnect").addEventListener("click", async () => {
        try {
            const { error } = await supabase.functions.invoke("spotify-disconnect", { body: {} });
            if (error) throw error;
            await loadProfile();
            byId("music-status").textContent = "Spotify se desconectó de tu perfil.";
        } catch (error) {
            byId("music-status").textContent = "No se pudo desconectar Spotify: " + error.message;
        }
    });

    const channel = supabase.channel("foxvtblog-updates")
        .on("postgres_changes", { event: "*", schema: "public", table: "posts" },
            () => scheduleRefresh("wall", loadWall))
        .on("postgres_changes", { event: "*", schema: "public", table: "post_comments" },
            () => scheduleRefresh("wall", loadWall))
        .on("postgres_changes", { event: "*", schema: "public", table: "featured_posts" },
            () => scheduleRefresh("featured", loadFeatured))
        .on("postgres_changes", { event: "*", schema: "public", table: "featured_comments" },
            () => scheduleRefresh("featured", loadFeatured))
        .on("postgres_changes", { event: "*", schema: "public", table: "profiles" },
            () => {
                scheduleRefresh("wall", loadWall);
                scheduleRefresh("featured", loadFeatured);
                if (currentUser) scheduleRefresh("profile", loadProfile);
            })
        .on("postgres_changes", { event: "*", schema: "public", table: "spotify_profiles" },
            () => {
                if (currentUser) scheduleRefresh("profile", loadProfile);
            })
        .subscribe((status) => {
            if (status === "CHANNEL_ERROR") {
                wallStatus.textContent =
                    "No se pudo activar la actualización en tiempo real del muro.";
            }
        });

    supabase.auth.onAuthStateChange((_event, session) => {
        setTimeout(() => handleSession(session?.user || null), 0);
    });
    supabase.auth.getSession().then(({ data, error }) => {
        if (error) {
            authStatus.textContent = "No se pudo recuperar la sesión: " + error.message;
            return;
        }
        handleSession(data.session?.user || null);
    });

    const spotifyResult = new URLSearchParams(window.location.search).get("spotify");
    if (spotifyResult === "connected") {
        byId("music-status").textContent = "Spotify conectado; actualizando música...";
        history.replaceState({}, document.title, window.location.pathname);
    } else if (spotifyResult) {
        byId("music-status").textContent =
            "No se pudo conectar Spotify (" + spotifyResult + ").";
    }
}
