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
    let userSettings = null;
    let currentBirthDate = null;
    let currentSpotifyProfile = null;
    let viewedProfile = null;
    let viewedSpotifyProfile = null;
    let viewedProfileId = null;
    let isSiteAdmin = false;
    let profileComplete = false;
    let authFormMode = "signin";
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
            ? currentProfile?.display_name || currentProfile?.username
            : null;
        const metadataName =
            user.user_metadata?.full_name || user.user_metadata?.name;
        return (profileName || metadataName || user.email || "Usuario").slice(0, 40);
    }

    function profileDisplayName(profile) {
        return profile?.display_name || profile?.username || "Usuario";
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

    async function renderPostMedia(container, mediaItems) {
        if (!mediaItems.length) return;
        const grid = document.createElement("div");
        grid.className = "post-media-grid";
        const sortedMedia = [...mediaItems].sort(
            (a, b) => (a.position || 0) - (b.position || 0),
        );
        const signedUrls = await Promise.all(sortedMedia.map(async (media) => {
            const { data, error } = await supabase.storage
                .from("post-media")
                .createSignedUrl(media.file_path, 3600);
            if (error) throw error;
            return data.signedUrl;
        }));
        sortedMedia.forEach((media, index) => {
            const url = signedUrls[index];
            let element;
            if (media.media_type === "video") {
                element = document.createElement("video");
                element.controls = true;
                element.preload = "metadata";
            } else {
                element = document.createElement("img");
                element.alt = "Imagen de la publicación";
            }
            const safeUrl = safeHttpsUrl(url);
            if (safeUrl) {
                element.src = safeUrl;
                element.hidden = false;
            } else {
                element.hidden = true;
            }
            grid.appendChild(element);
        });
        container.appendChild(grid);
    }

    function renderProfile() {
        const profile = viewedProfileId ? viewedProfile : currentProfile;
        const spotify = viewedProfileId ? viewedSpotifyProfile : currentSpotifyProfile;
        const isOwnProfile = Boolean(currentUser && profile?.id === currentUser.id);
        byId("profile-name").textContent =
            profile?.display_name || profile?.username ||
            (viewedProfileId ? "Perfil" : userDisplayName());
        byId("profile-username").textContent =
            profile?.username ? "@" + profile.username : "";
        const roleBadge = byId("profile-role-badge");
        roleBadge.hidden = !profile?.site_role;
        roleBadge.textContent = profile?.site_role === "owner"
            ? "OWNER"
            : profile?.site_role === "admin" ? "ADMIN" : "";
        byId("profile-bio").textContent = profile?.bio || "";
        const profileCss = byId("profile-page").style;
        profileCss.fontFamily = fontFamilies[profile?.font] || fontFamilies.Arial;
        for (const property of [
            "background-color",
            "color",
            "border-color",
            "border-radius",
            "font-family",
            "text-align",
        ]) {
            profileCss.removeProperty(property);
        }
        try {
            parseProfileCss(profile?.custom_css || "").forEach((value, property) => {
                profileCss.setProperty(property, property === "font-family"
                    ? fontFamilies[value]
                    : value);
            });
        } catch {
            profileStatus.textContent = "Se omitió una personalización CSS no válida.";
        }
        setImage(
            byId("profile-avatar"),
            profile?.photo_url || (isOwnProfile ? currentUser?.user_metadata?.avatar_url : ""),
        );
        byId("profile-avatar-button").hidden =
            !profile?.photo_url && !(isOwnProfile && currentUser?.user_metadata?.avatar_url);
        byId("profile-avatar-button").disabled = !isOwnProfile;
        setImage(byId("profile-background"), profile?.background_url);

        const details = byId("profile-details");
        details.textContent = "";
        const detailFields = [
            ["Estudios", profile?.education],
            ["Trabajo", profile?.work],
            ["Edad", profile?.age === null || profile?.age === undefined
                ? ""
                : profile.age + " años"],
            ["Género", profile?.gender],
        ];
        detailFields.filter(([, value]) => value).forEach(([label, value]) => {
            const term = document.createElement("dt");
            const description = document.createElement("dd");
            term.textContent = label;
            description.textContent = value;
            details.append(term, description);
        });

        const musicStatus = byId("music-status");
        const musicTrack = byId("music-track");
        const track = spotify?.now_playing;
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
            musicStatus.textContent = spotify?.connected
                ? "Spotify conectado; no hay una canción reproduciéndose."
                : "";
            musicTrack.textContent = "";
        }

        byId("edit-profile").hidden = !isOwnProfile;
        byId("media-upload-form").hidden = !isOwnProfile;
        byId("spotify-connect").hidden =
            !isOwnProfile || Boolean(spotify?.connected);
        byId("spotify-refresh").hidden =
            !isOwnProfile || !spotify?.connected;
        byId("spotify-disconnect").hidden =
            !isOwnProfile || !spotify?.connected;

        const ownPhoto = currentProfile?.photo_url || currentUser?.user_metadata?.avatar_url;
        setImage(byId("nav-avatar"), ownPhoto);
        byId("profile-nav-avatar").hidden = !currentUser || !ownPhoto;
    }

    function fillProfileForm() {
        byId("profile-username-input").value = currentProfile?.username || "";
        byId("profile-name-input").value =
            currentProfile?.display_name || "";
        byId("profile-bio-input").value = currentProfile?.bio || "";
        byId("profile-education-input").value = currentProfile?.education || "";
        byId("profile-work-input").value = currentProfile?.work || "";
        byId("profile-birth-date-input").value = currentBirthDate || "";
        byId("profile-gender-input").value = currentProfile?.gender || "";
        byId("avatar-url").value = currentProfile?.photo_url || "";
        byId("background-url").value = currentProfile?.background_url || "";
        byId("profile-font").value =
            fontFamilies[currentProfile?.font] ? currentProfile.font : "Arial";
        byId("profile-css-input").value = currentProfile?.custom_css || "";
    }

    const today = new Date();
    byId("profile-birth-date-input").max = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, "0"),
        String(today.getDate()).padStart(2, "0"),
    ].join("-");

    function parseProfileCss(cssText) {
        const allowed = {
            "background-color": (value) => /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value),
            "color": (value) => /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value),
            "border-color": (value) => /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value),
            "border-radius": (value) => {
                const match = /^(0|[1-9]\d{0,2})(px|rem|%)$/.exec(value);
                if (!match) return false;
                const amount = Number(match[1]);
                return match[2] === "px" ? amount <= 40
                    : match[2] === "rem" ? amount <= 3
                    : amount <= 50;
            },
            "font-family": (value) => Object.prototype.hasOwnProperty.call(fontFamilies, value),
            "text-align": (value) => ["left", "center", "right"].includes(value),
        };
        const styles = new Map();
        cssText.split(/\r?\n/).forEach((line, index) => {
            if (!line.trim()) return;
            const declaration = /^\s*([a-z-]+)\s*:\s*([^;{}]+?)\s*;?\s*$/.exec(line);
            if (!declaration) {
                throw new Error(`La declaración CSS de la línea ${index + 1} no es válida.`);
            }
            const property = declaration[1].toLowerCase();
            const value = declaration[2].trim();
            if (!Object.prototype.hasOwnProperty.call(allowed, property) ||
                !allowed[property](value)) {
                throw new Error(`La propiedad o el valor CSS de la línea ${index + 1} no está permitido.`);
            }
            styles.set(property, value);
        });
        return styles;
    }

    async function ensureProfile(user) {
        const { data: existingProfile, error: readError } = await supabase
            .from("profiles")
            .select("*")
            .eq("id", user.id)
            .maybeSingle();
        if (readError) throw readError;
        let profile = existingProfile;
        if (!profile) {
            const name = (
                user.user_metadata?.full_name ||
                user.user_metadata?.name ||
                ""
            ).slice(0, 40);
            const { data, error } = await supabase
                .from("profiles")
                .insert({
                id: user.id,
                display_name: name,
                username: "user_" + user.id.replace(/-/g, ""),
                bio: "",
                education: "",
                work: "",
                gender: "Prefiero no indicarlo",
                photo_url: safeHttpsUrl(user.user_metadata?.avatar_url),
                background_url: "",
                font: "Arial",
                custom_css: "",
            })
                .select("*")
                .single();
            if (error) throw error;
            profile = data;
        }

        const { data: privateProfile, error: privateReadError } = await supabase
            .from("profile_private")
            .select("user_id")
            .eq("user_id", user.id)
            .maybeSingle();
        if (privateReadError) throw privateReadError;
        if (!privateProfile) {
            const { error } = await supabase.from("profile_private").insert({
                user_id: user.id,
            });
            if (error) throw error;
        }
        return profile;
    }

    async function loadProfile() {
        if (!currentUser) {
            currentProfile = null;
            currentBirthDate = null;
            currentSpotifyProfile = null;
            profileComplete = false;
            byId("post-body").disabled = true;
            byId("post-media-files").disabled = true;
            byId("post-visibility").disabled = true;
            byId("publish-post").disabled = true;
            byId("featured-comment-body").disabled = true;
            byId("send-featured-comment").disabled = true;
            renderProfile();
            return;
        }

        const [profileResult, privateResult, spotifyResult] = await Promise.all([
            supabase.from("profile_public").select("*").eq("id", currentUser.id).maybeSingle(),
            supabase.from("profile_private").select("birth_date")
                .eq("user_id", currentUser.id).maybeSingle(),
            supabase.from("spotify_profiles")
                .select("connected, now_playing")
                .eq("user_id", currentUser.id)
                .maybeSingle(),
        ]);
        if (profileResult.error) throw profileResult.error;
        if (privateResult.error) throw privateResult.error;
        if (spotifyResult.error) throw spotifyResult.error;
        currentProfile = profileResult.data;
        currentBirthDate = privateResult.data?.birth_date || null;
        currentSpotifyProfile = spotifyResult.data;
        profileComplete = Boolean(
            /^[a-z0-9_]{3,24}$/.test(currentProfile?.username || "") &&
            currentProfile?.gender &&
            currentBirthDate &&
            currentBirthDate <= byId("profile-birth-date-input").max,
        );
        byId("post-body").disabled = !profileComplete;
        byId("post-media-files").disabled = !profileComplete;
        byId("post-visibility").disabled = !profileComplete;
        byId("publish-post").disabled = !profileComplete;
        byId("featured-comment-body").disabled = !profileComplete;
        byId("send-featured-comment").disabled = !profileComplete;
        if (!viewedProfileId || viewedProfileId === currentUser.id) {
            viewedProfile = currentProfile;
            viewedSpotifyProfile = currentSpotifyProfile;
            viewedProfileId = currentUser.id;
            renderProfile();
        }
        syncSpotifyPolling();
    }

    async function loadProfiles(userIds) {
        const ids = [...new Set(userIds.filter(Boolean))];
        if (ids.length === 0) return new Map();
        const { data, error } = await supabase
            .from("profile_public")
            .select("id, username, display_name, bio, photo_url, background_url, font, site_role")
            .in("id", ids);
        if (error) throw error;
        return new Map(data.map((profile) => [profile.id, profile]));
    }

    function makeProfileLink(userId, name, photoUrl = "", siteRole = null) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "profile-link";
        const avatar = document.createElement("img");
        avatar.className = "profile-link-avatar";
        avatar.alt = "";
        setImage(avatar, photoUrl);
        const profileName = document.createElement("span");
        profileName.textContent = name || "Usuario";
        link.append(avatar, profileName);
        if (siteRole) {
            const badge = document.createElement("span");
            badge.className = "role-badge";
            badge.textContent = siteRole === "owner" ? "OWNER" : "ADMIN";
            link.appendChild(badge);
        }
        link.addEventListener("click", () => openPublicProfile(userId));
        return link;
    }

    function setOptionsView(name) {
        const views = ["relations", "notifications", "settings", "policy"];
        views.forEach((view) => {
            byId(`options-${view}`).hidden = view !== name;
            byId(`menu-${view}`).setAttribute("aria-pressed", String(view === name));
        });
        if (name === "relations") {
            loadRelationships().catch((error) => {
                byId("relationship-summary").textContent =
                    "No se pudieron cargar las relaciones: " + error.message;
            });
        }
        if (name === "notifications") loadNotifications();
    }

    for (const [buttonId, view] of [
        ["menu-relations", "relations"],
        ["menu-notifications", "notifications"],
        ["menu-settings", "settings"],
        ["menu-policy", "policy"],
    ]) {
        byId(buttonId).addEventListener("click", () => setOptionsView(view));
    }
    byId("options-menu").addEventListener("toggle", () => {
        if (!byId("options-menu").open || !currentUser) return;
        loadRelationships().catch((error) => {
            byId("relationship-summary").textContent =
                "No se pudieron cargar las relaciones: " + error.message;
        });
        refreshNotificationBadge().catch((error) => {
            byId("notifications-status").textContent =
                "No se pudo consultar el aviso de notificaciones: " + error.message;
        });
    });

    async function loadUserSettings() {
        if (!currentUser) return;
        const { data: settings, error } = await supabase.from("user_settings")
            .select("*")
            .eq("user_id", currentUser.id)
            .maybeSingle();
        if (error) throw error;
        if (settings) {
            userSettings = settings;
        } else {
            const { data, error: insertError } = await supabase.from("user_settings")
                .insert({ user_id: currentUser.id })
                .select("*")
                .single();
            if (insertError) throw insertError;
            userSettings = data;
        }
        byId("default-post-visibility").value =
            userSettings.default_post_visibility || "public";
        byId("post-visibility").value =
            userSettings.default_post_visibility || "public";
        byId("notify-followers").checked = userSettings.notify_followers;
        byId("notify-friends").checked = userSettings.notify_friends;
        byId("notify-friend-posts").checked = userSettings.notify_friend_posts;
    }

    function renderRelationshipList(container, userIds, profiles, emptyMessage) {
        container.textContent = "";
        if (!userIds.length) {
            container.textContent = emptyMessage;
            return;
        }
        userIds.forEach((userId) => {
            const profile = profiles.get(userId);
            const entry = document.createElement("div");
            entry.className = "relationship-entry";
            entry.appendChild(makeProfileLink(
                userId,
                profileDisplayName(profile),
                profile?.photo_url,
            ));
            container.appendChild(entry);
        });
    }

    async function loadRelationships() {
        if (!currentUser) return;
        const [followingResult, followersResult] = await Promise.all([
            supabase.from("follows")
                .select("followed_id")
                .eq("follower_id", currentUser.id)
                .order("created_at", { ascending: false })
                .limit(500),
            supabase.from("follows")
                .select("follower_id")
                .eq("followed_id", currentUser.id)
                .order("created_at", { ascending: false })
                .limit(500),
        ]);
        if (followingResult.error) throw followingResult.error;
        if (followersResult.error) throw followersResult.error;
        const followingIds = followingResult.data.map((row) => row.followed_id);
        const followerIds = followersResult.data.map((row) => row.follower_id);
        const followerSet = new Set(followerIds);
        const friendIds = followingIds.filter((id) => followerSet.has(id));
        const profiles = await loadProfiles([...followingIds, ...followerIds]);
        byId("relationship-summary").textContent =
            `${friendIds.length} amistades · ${followingIds.length} siguiendo · ${followerIds.length} seguidores`;
        renderRelationshipList(
            byId("friends-list"), friendIds, profiles, "Todavía no tienes amistades.",
        );
        renderRelationshipList(
            byId("following-list"), followingIds, profiles, "Aún no sigues a nadie.",
        );
        renderRelationshipList(
            byId("followers-list"), followerIds, profiles, "Todavía no tienes seguidores.",
        );
    }

    async function refreshFollowButton(targetId) {
        const button = byId("follow-profile");
        const isOwnProfile = currentUser?.id === targetId;
        button.hidden = !currentUser || isOwnProfile;
        byId("follow-status").textContent = "";
        if (button.hidden) return;
        const [followingResult, followedByResult] = await Promise.all([
            supabase.from("follows").select("follower_id")
                .eq("follower_id", currentUser.id)
                .eq("followed_id", targetId).maybeSingle(),
            supabase.from("follows").select("follower_id")
                .eq("follower_id", targetId)
                .eq("followed_id", currentUser.id).maybeSingle(),
        ]);
        if (followingResult.error) throw followingResult.error;
        if (followedByResult.error) throw followedByResult.error;
        const following = Boolean(followingResult.data);
        const mutual = following && Boolean(followedByResult.data);
        button.dataset.following = String(following);
        button.textContent = mutual ? "Amistad · Dejar de seguir"
            : following ? "Dejar de seguir"
            : "Seguir";
    }

    async function toggleFollow(targetId, shouldFollow, status = byId("user-search-status")) {
        if (!currentUser || currentUser.id === targetId) return false;
        try {
            if (shouldFollow) {
                const { error } = await supabase.from("follows").upsert({
                    follower_id: currentUser.id,
                    followed_id: targetId,
                }, {
                    onConflict: "follower_id,followed_id",
                    ignoreDuplicates: true,
                });
                if (error) throw error;
            } else {
                const { error } = await supabase.from("follows")
                    .delete()
                    .eq("follower_id", currentUser.id)
                    .eq("followed_id", targetId);
                if (error) throw error;
            }
        } catch (error) {
            status.textContent = "No se pudo actualizar el seguimiento: " + error.message;
            return false;
        }
        status.textContent = shouldFollow
            ? "Ahora sigues a esta persona."
            : "Dejaste de seguir a esta persona.";
        try {
            await Promise.all([loadRelationships(), refreshNotificationBadge()]);
            if (viewedProfileId === targetId) {
                await refreshFollowButton(targetId);
            }
            if (!byId("options-notifications").hidden) await loadNotifications();
        } catch (error) {
            status.textContent += " No se pudieron actualizar todos los datos: " + error.message;
        }
        return true;
    }

    byId("follow-profile").addEventListener("click", async () => {
        const button = byId("follow-profile");
        button.disabled = true;
        await toggleFollow(
            viewedProfileId,
            button.dataset.following !== "true",
            byId("follow-status"),
        );
        button.disabled = false;
    });

    byId("user-search-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const query = byId("user-search").value.trim().toLowerCase();
        const status = byId("user-search-status");
        const results = byId("user-search-results");
        results.textContent = "";
        if (!/^[a-z0-9_]{2,24}$/.test(query)) {
            status.textContent = "Escribe al menos 2 caracteres válidos del nombre de usuario.";
            return;
        }
        status.textContent = "Buscando...";
        try {
            const { data, error } = await supabase.from("profile_public")
                .select("id, username, display_name, photo_url")
                .ilike("username", `${query.replace(/[\\%_]/g, "\\$&")}%`)
                .neq("id", currentUser.id)
                .order("username")
                .limit(10);
            if (error) throw error;
            if (!data.length) {
                status.textContent = "No se encontraron perfiles.";
                return;
            }
            status.textContent = "Resultados:";
            const relationResult = await supabase.from("follows")
                .select("followed_id")
                .eq("follower_id", currentUser.id)
                .in("followed_id", data.map((profile) => profile.id));
            if (relationResult.error) throw relationResult.error;
            const followedIds = new Set(
                relationResult.data.map((relation) => relation.followed_id),
            );
            data.forEach((profile) => {
                const entry = document.createElement("div");
                entry.className = "relationship-entry";
                entry.appendChild(makeProfileLink(
                    profile.id,
                    profileDisplayName(profile),
                    profile.photo_url,
                ));
                const followButton = document.createElement("button");
                followButton.type = "button";
                followButton.textContent = followedIds.has(profile.id)
                    ? "Dejar de seguir"
                    : "Seguir";
                followButton.addEventListener("click", async () => {
                    followButton.disabled = true;
                    const shouldFollow = !followedIds.has(profile.id);
                    const updated = await toggleFollow(profile.id, shouldFollow, status);
                    if (updated) {
                        if (shouldFollow) followedIds.add(profile.id);
                        else followedIds.delete(profile.id);
                        followButton.textContent = shouldFollow
                            ? "Dejar de seguir"
                            : "Seguir";
                    }
                    followButton.disabled = false;
                });
                entry.appendChild(followButton);
                results.appendChild(entry);
            });
        } catch (error) {
            status.textContent = "No se pudo buscar: " + error.message;
        }
    });

    async function refreshNotificationBadge() {
        if (!currentUser) return;
        const { count, error } = await supabase.from("notifications")
            .select("id", { count: "exact", head: true })
            .is("read_at", null);
        if (error) throw error;
        const badge = byId("notification-count");
        badge.hidden = !count;
        badge.textContent = count > 99 ? "99+" : String(count || 0);
    }

    async function loadNotifications() {
        if (!currentUser) return;
        const status = byId("notifications-status");
        const container = byId("notifications-list");
        status.textContent = "Cargando notificaciones...";
        container.textContent = "";
        try {
            const { data: notifications, error } = await supabase.from("notifications")
                .select("id, actor_id, kind, post_id, created_at, read_at")
                .order("created_at", { ascending: false })
                .limit(100);
            if (error) throw error;
            const profiles = await loadProfiles(
                notifications.map((notification) => notification.actor_id),
            );
            status.textContent = "";
            if (!notifications.length) {
                status.textContent = "No tienes notificaciones.";
                return;
            }
            notifications.forEach((notification) => {
                const entry = document.createElement("article");
                entry.className = "notification-entry" +
                    (notification.read_at ? "" : " unread");
                const actor = profiles.get(notification.actor_id);
                const message = notification.kind === "new_follower"
                    ? "empezó a seguirte."
                    : notification.kind === "new_friend"
                    ? "Ahora son amistades."
                    : "publicó una nueva publicación.";
                const text = document.createElement("p");
                text.append(
                    makeProfileLink(
                        notification.actor_id,
                        profileDisplayName(actor),
                        actor?.photo_url,
                    ),
                    document.createTextNode(" " + message),
                );
                const date = document.createElement("small");
                date.textContent = formatDate(notification.created_at);
                entry.append(text, date);
                if (notification.kind === "friend_post") {
                    const viewPost = document.createElement("button");
                    viewPost.type = "button";
                    viewPost.textContent = "Ver muro";
                    viewPost.addEventListener("click", () => {
                        byId("options-menu").open = false;
                        window.location.hash = "home";
                    });
                    entry.appendChild(viewPost);
                }
                if (!notification.read_at) {
                    const markRead = document.createElement("button");
                    markRead.type = "button";
                    markRead.textContent = "Marcar leída";
                    markRead.addEventListener("click", async () => {
                        markRead.disabled = true;
                        const { error: updateError } = await supabase
                            .from("notifications")
                            .update({ read_at: new Date().toISOString() })
                            .eq("id", notification.id);
                        if (updateError) {
                            markRead.disabled = false;
                            status.textContent =
                                "No se pudo marcar como leída: " + updateError.message;
                            return;
                        }
                        await loadNotifications();
                        await refreshNotificationBadge();
                    });
                    entry.appendChild(markRead);
                }
                container.appendChild(entry);
            });
        } catch (error) {
            status.textContent = "No se pudieron cargar las notificaciones: " + error.message;
        }
    }

    byId("mark-notifications-read").addEventListener("click", async () => {
        const { error } = await supabase.from("notifications")
            .update({ read_at: new Date().toISOString() })
            .is("read_at", null);
        if (error) {
            byId("notifications-status").textContent =
                "No se pudieron marcar como leídas: " + error.message;
            return;
        }
        await Promise.all([loadNotifications(), refreshNotificationBadge()]);
    });

    byId("settings-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!currentUser) return;
        const button = byId("save-settings");
        button.disabled = true;
        byId("settings-status").textContent = "Guardando...";
        const updates = {
            default_post_visibility: byId("default-post-visibility").value,
            notify_followers: byId("notify-followers").checked,
            notify_friends: byId("notify-friends").checked,
            notify_friend_posts: byId("notify-friend-posts").checked,
            updated_at: new Date().toISOString(),
        };
        try {
            const { data, error } = await supabase.from("user_settings")
                .update(updates)
                .eq("user_id", currentUser.id)
                .select("*")
                .single();
            if (error) throw error;
            userSettings = data;
            byId("post-visibility").value = userSettings.default_post_visibility;
            byId("settings-status").textContent = "Configuración guardada.";
        } catch (error) {
            byId("settings-status").textContent =
                "No se pudo guardar la configuración: " + error.message;
        } finally {
            button.disabled = false;
        }
    });

    byId("options-my-profile").addEventListener("click", () => {
        byId("options-menu").open = false;
        if (currentUser) openPublicProfile(currentUser.id);
    });

    async function openPublicProfile(userId) {
        window.location.hash = "profile/" + encodeURIComponent(userId);
    }

    async function removePost(postId, status, button, refresh) {
        if (!window.confirm("¿Eliminar esta publicación y sus archivos multimedia?")) return;
        button.disabled = true;
        status.textContent = "Eliminando publicación...";
        try {
            const { data: media, error: mediaError } = await supabase
                .from("post_media")
                .select("file_path")
                .eq("post_id", postId);
            if (mediaError) throw mediaError;
            if (media.length) {
                const { error: storageError } = await supabase.storage
                    .from("post-media")
                    .remove(media.map((item) => item.file_path));
                if (storageError) throw storageError;
            }
            const { error } = await supabase.from("posts").delete().eq("id", postId);
            if (error) throw error;
            status.textContent = "Publicación eliminada.";
            try {
                await refresh();
            } catch (error) {
                status.textContent =
                    "Publicación eliminada, pero no se pudo actualizar la vista: " + error.message;
            }
        } catch (error) {
            status.textContent = "No se pudo eliminar la publicación: " + error.message;
            button.disabled = false;
        }
    }

    async function loadProfileActivity(userId) {
        const postsContainer = byId("profile-posts");
        const commentsContainer = byId("profile-comments");
        const mediaContainer = byId("profile-media-items");
        const status = byId("profile-activity-status");
        if (viewedProfileId !== userId) return;
        postsContainer.textContent = "";
        commentsContainer.textContent = "";
        mediaContainer.textContent = "";
        status.textContent = "Cargando actividad...";

        const [postsResult, commentsResult, featuredCommentsResult, mediaResult] = await Promise.all([
            supabase.from("posts")
                .select("id, body, visibility, created_at")
                .eq("author_id", userId)
                .order("created_at", { ascending: false })
                .limit(100),
            supabase.from("post_comments")
                .select("id, post_id, body, created_at")
                .eq("author_id", userId)
                .order("created_at", { ascending: false })
                .limit(200),
            supabase.from("featured_comments")
                .select("id, body, created_at")
                .eq("author_id", userId)
                .order("created_at", { ascending: false })
                .limit(200),
            supabase.from("profile_media")
                .select("id, user_id, file_path, caption, created_at")
                .eq("user_id", userId)
                .order("created_at", { ascending: false })
                .limit(100),
        ]);
        if (postsResult.error) throw postsResult.error;
        if (commentsResult.error) throw commentsResult.error;
        if (featuredCommentsResult.error) throw featuredCommentsResult.error;
        if (mediaResult.error) throw mediaResult.error;
        if (viewedProfileId !== userId) return;

        const comments = commentsResult.data;
        const commentedPostIds = [...new Set(comments.map((comment) => comment.post_id))];
        let parentPosts = [];
        if (commentedPostIds.length) {
            const { data, error } = await supabase.from("posts")
                .select("id, body")
                .in("id", commentedPostIds);
            if (error) throw error;
            parentPosts = data;
        }
        const postBodies = new Map(parentPosts.map((post) => [post.id, post.body]));
        let profilePostMedia = [];
        const profilePostIds = postsResult.data.map((post) => post.id);
        if (profilePostIds.length) {
            const { data, error } = await supabase
                .from("post_media")
                .select("post_id, file_path, media_type, position")
                .in("post_id", profilePostIds)
                .order("position", { ascending: true });
            if (error) throw error;
            profilePostMedia = data;
        }
        const profileMediaByPost = new Map();
        profilePostMedia.forEach((media) => {
            if (!profileMediaByPost.has(media.post_id)) {
                profileMediaByPost.set(media.post_id, []);
            }
            profileMediaByPost.get(media.post_id).push(media);
        });
        status.textContent = "";
        if (postsResult.data.length === 0) {
            postsContainer.textContent =
                "No hay publicaciones públicas o visibles para ti.";
        }
        for (const post of postsResult.data) {
            const item = document.createElement("article");
            item.className = "profile-activity-item";
            const heading = document.createElement("h3");
            const body = document.createElement("p");
            const date = document.createElement("small");
            heading.textContent = post.visibility === "friends"
                ? "Publicó solo para sus amistades"
                : "Publicó";
            body.className = "post-body";
            body.textContent = post.body || "Publicación multimedia";
            date.textContent = formatDate(post.created_at);
            item.append(heading, body, date);
            await renderPostMedia(item, profileMediaByPost.get(post.id) || []);
            if (isSiteAdmin) {
                const removeButton = document.createElement("button");
                removeButton.type = "button";
                removeButton.textContent = "Eliminar publicación";
                removeButton.addEventListener("click", () =>
                    removePost(post.id, status, removeButton, () => loadProfileActivity(userId)));
                item.appendChild(removeButton);
            }
            postsContainer.appendChild(item);
        }

        const commentEntries = [
            ...comments.map((comment) => ({ ...comment, kind: "comment" })),
            ...featuredCommentsResult.data.map((comment) => ({
                ...comment,
                kind: "featured-comment",
            })),
        ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        if (commentEntries.length === 0) {
            commentsContainer.textContent = "Aún no hay respuestas ni comentarios.";
        }
        commentEntries.forEach((entry) => {
            const item = document.createElement("article");
            item.className = "profile-activity-item";
            const heading = document.createElement("h3");
            const body = document.createElement("p");
            const date = document.createElement("small");
            body.className = "post-body";
            body.textContent = entry.body;
            date.textContent = formatDate(entry.created_at);
            if (entry.kind === "featured-comment") {
                heading.textContent = "Comentó en la publicación principal de FoxKira64";
                item.append(heading, body, date);
                if (isSiteAdmin) {
                    const removeButton = document.createElement("button");
                    removeButton.type = "button";
                    removeButton.textContent = "Eliminar comentario";
                    removeButton.addEventListener("click", async () => {
                        if (!window.confirm("¿Eliminar este comentario?")) return;
                        removeButton.disabled = true;
                        status.textContent = "Eliminando comentario...";
                        try {
                            const { error } = await supabase.from("featured_comments")
                                .delete().eq("id", entry.id);
                            if (error) throw error;
                            status.textContent = "Comentario eliminado.";
                            await loadProfileActivity(userId);
                        } catch (error) {
                            status.textContent = "No se pudo eliminar el comentario: " + error.message;
                            removeButton.disabled = false;
                        }
                    });
                    item.appendChild(removeButton);
                }
                commentsContainer.appendChild(item);
                return;
            }
            heading.textContent = "Comentó en una publicación";
            const parentBody = postBodies.get(entry.post_id);
            if (parentBody) {
                const context = document.createElement("blockquote");
                context.textContent = parentBody;
                item.append(heading, context, body, date);
            } else {
                item.append(heading, body, date);
            }
            if (isSiteAdmin) {
                const removeButton = document.createElement("button");
                removeButton.type = "button";
                removeButton.textContent = "Eliminar comentario";
                removeButton.addEventListener("click", async () => {
                    if (!window.confirm("¿Eliminar este comentario?")) return;
                    removeButton.disabled = true;
                    status.textContent = "Eliminando comentario...";
                    try {
                        const { error } = await supabase.from("post_comments")
                            .delete().eq("id", entry.id);
                        if (error) throw error;
                        status.textContent = "Comentario eliminado.";
                        await loadProfileActivity(userId);
                    } catch (error) {
                        status.textContent = "No se pudo eliminar el comentario: " + error.message;
                        removeButton.disabled = false;
                    }
                });
                item.appendChild(removeButton);
            }
            commentsContainer.appendChild(item);
        });

        if (mediaResult.data.length === 0) {
            mediaContainer.textContent = "Aún no hay imágenes en este perfil.";
        }
        mediaResult.data.forEach((media) => {
            const item = document.createElement("figure");
            item.className = "profile-media-item";
            const image = document.createElement("img");
            const imageUrl = supabase.storage.from("profile-media")
                .getPublicUrl(media.file_path).data.publicUrl;
            setImage(image, imageUrl);
            image.alt = media.caption || "Imagen del perfil";
            const caption = document.createElement("figcaption");
            caption.textContent = media.caption || formatDate(media.created_at);
            item.append(image, caption);
            if (currentUser?.id === userId || isSiteAdmin) {
                const removeButton = document.createElement("button");
                removeButton.type = "button";
                removeButton.textContent = "Eliminar";
                removeButton.addEventListener("click", async () => {
                    removeButton.disabled = true;
                    byId("media-status").textContent = "Eliminando imagen...";
                    try {
                        const { error: storageError } = await supabase.storage
                            .from("profile-media").remove([media.file_path]);
                        if (storageError) throw storageError;
                        const { error } = await supabase.from("profile_media")
                            .delete().eq("id", media.id).eq("user_id", userId);
                        if (error) throw error;
                        byId("media-status").textContent = "Imagen eliminada.";
                        await loadProfileActivity(userId);
                    } catch (error) {
                        byId("media-status").textContent =
                            "No se pudo eliminar la imagen: " + error.message;
                        removeButton.disabled = false;
                    }
                });
                item.appendChild(removeButton);
            }
            mediaContainer.appendChild(item);
        });
    }

    async function loadViewedProfile(userId) {
        const requestedId = userId || currentUser?.id;
        if (!requestedId) return;
        const changedProfile = viewedProfileId !== requestedId;
        viewedProfileId = requestedId;
        if (changedProfile) {
            viewedProfile = null;
            viewedSpotifyProfile = null;
            renderProfile();
        }
        byId("profile-status").textContent = "";
        byId("profile-activity-status").textContent = "";
        byId("media-status").textContent = "";
        try {
            const [profileResult, spotifyResult] = await Promise.all([
                supabase.from("profile_public").select("*").eq("id", requestedId).maybeSingle(),
                supabase.from("spotify_profiles")
                    .select("connected, now_playing")
                    .eq("user_id", requestedId)
                    .maybeSingle(),
            ]);
            if (profileResult.error) throw profileResult.error;
            if (spotifyResult.error) throw spotifyResult.error;
            if (viewedProfileId !== requestedId) return;
            if (!profileResult.data) {
                byId("profile-status").textContent = "No se encontró ese perfil.";
                byId("profile-posts").textContent = "";
                byId("profile-comments").textContent = "";
                byId("profile-media-items").textContent = "";
                return;
            }
            viewedProfile = profileResult.data;
            viewedSpotifyProfile = spotifyResult.data;
            renderProfile();
            await refreshFollowButton(requestedId);
            if (currentUser?.id === requestedId) fillProfileForm();
            await loadProfileActivity(requestedId);
        } catch (error) {
            if (viewedProfileId !== requestedId) return;
            byId("profile-status").textContent = "No se pudo cargar el perfil: " + error.message;
            byId("profile-activity-status").textContent =
                "No se pudo cargar la actividad: " + error.message;
        }
    }

    function setActiveProfileTab(tabId) {
        const tabs = [
            ["tab-posts", "profile-posts-panel"],
            ["tab-comments", "profile-comments-panel"],
            ["tab-media", "profile-media-panel"],
        ];
        tabs.forEach(([buttonId, panelId]) => {
            const selected = buttonId === tabId;
            const button = byId(buttonId);
            button.setAttribute("aria-selected", String(selected));
            button.tabIndex = selected ? 0 : -1;
            byId(panelId).hidden = !selected;
        });
    }

    for (const tabId of ["tab-posts", "tab-comments", "tab-media"]) {
        byId(tabId).addEventListener("click", () => setActiveProfileTab(tabId));
        byId(tabId).addEventListener("keydown", (event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const tabIds = ["tab-posts", "tab-comments", "tab-media"];
            const direction = event.key === "ArrowRight" ? 1 : -1;
            const currentIndex = tabIds.indexOf(tabId);
            const nextTabId = tabIds[(currentIndex + direction + tabIds.length) % tabIds.length];
            byId(nextTabId).focus();
            setActiveProfileTab(nextTabId);
        });
    }

    function renderRoute() {
        const pageIds = ["login-page", "home-page", "profile-page"];
        pageIds.forEach((id) => { byId(id).hidden = true; });
        const nav = byId("main-nav");
        nav.hidden = !currentUser || !profileComplete;
        byId("options-menu").hidden = !currentUser || !profileComplete;
        if (!currentUser) {
            if (byId("profile-editor-dialog").open) {
                byId("profile-editor-dialog").close();
            }
            byId("login-page").hidden = false;
            return;
        }
        if (!profileComplete) {
            if (!byId("profile-editor-dialog").open) {
                byId("profile-editor-title").textContent = "Completa tu perfil";
                byId("close-profile-editor").hidden = true;
                byId("profile-setup-logout").hidden = false;
                fillProfileForm();
                byId("profile-editor-dialog").showModal();
            }
            return;
        }
        byId("profile-editor-title").textContent = "Editar perfil";
        byId("close-profile-editor").hidden = false;
        byId("profile-setup-logout").hidden = true;

        const route = window.location.hash.replace(/^#/, "");
        if (route.startsWith("profile")) {
            let targetId;
            try {
                targetId = decodeURIComponent(route.split("/")[1] || currentUser.id);
            } catch {
                targetId = "";
            }
            byId("profile-page").hidden = false;
            if (!/^[0-9a-f-]{36}$/i.test(targetId)) {
                byId("profile-status").textContent = "La dirección del perfil no es válida.";
                return;
            }
            loadViewedProfile(targetId);
            return;
        }

        byId("home-page").hidden = false;
        if (route !== "home") window.history.replaceState({}, "", "#home");
    }

    function renderComments(container, comments, names, table) {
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
                makeProfileLink(
                    comment.author_id,
                    profileDisplayName(author),
                    author?.photo_url,
                    author?.site_role,
                ),
                document.createTextNode(" · " + formatDate(comment.created_at)),
            );
            item.append(body, details);
            if (isSiteAdmin) {
                const status = document.createElement("p");
                status.className = "status";
                const removeButton = document.createElement("button");
                removeButton.type = "button";
                removeButton.textContent = "Eliminar comentario";
                removeButton.addEventListener("click", async () => {
                    if (!window.confirm("¿Eliminar este comentario?")) return;
                    removeButton.disabled = true;
                    status.textContent = "Eliminando comentario...";
                    try {
                        const { error } = await supabase.from(table)
                            .delete().eq("id", comment.id);
                        if (error) throw error;
                        status.textContent = "Comentario eliminado.";
                        await (table === "featured_comments" ? loadFeatured() : loadWall());
                    } catch (error) {
                        status.textContent = "No se pudo eliminar el comentario: " + error.message;
                        removeButton.disabled = false;
                    }
                });
                item.append(removeButton, status);
            }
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
            .order("created_at", { ascending: false })
            .limit(200);
        if (commentsError) throw commentsError;
        const names = await loadProfiles(comments.map((comment) => comment.author_id));
        renderComments(byId("featured-comments"), comments, names, "featured_comments");
        byId("featured-comment-body").disabled = !currentUser;
        byId("send-featured-comment").disabled = !currentUser;
    }

    async function loadWall() {
        const { data: posts, error: postsError } = await supabase
            .from("posts")
            .select("id, author_id, body, visibility, created_at")
            .order("created_at", { ascending: false })
            .limit(50);
        if (postsError) throw postsError;

        const postIds = posts.map((post) => post.id);
        let comments = [];
        let postMedia = [];
        if (postIds.length) {
            const [commentsResult, mediaResult] = await Promise.all([
                supabase
                    .from("post_comments")
                    .select("id, post_id, author_id, body, created_at")
                    .in("post_id", postIds)
                    .order("created_at", { ascending: false })
                    .limit(1000),
                supabase
                    .from("post_media")
                    .select("post_id, file_path, media_type, position")
                    .in("post_id", postIds)
                    .order("position", { ascending: true }),
            ]);
            if (commentsResult.error) throw commentsResult.error;
            if (mediaResult.error) throw mediaResult.error;
            comments = commentsResult.data;
            postMedia = mediaResult.data;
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
        const mediaByPost = new Map();
        postMedia.forEach((media) => {
            if (!mediaByPost.has(media.post_id)) mediaByPost.set(media.post_id, []);
            mediaByPost.get(media.post_id).push(media);
        });

        const container = byId("posts");
        container.textContent = "";
        if (posts.length === 0) {
            container.textContent = "No hay publicaciones públicas o visibles para ti.";
            return;
        }

        for (const post of posts) {
            const article = document.createElement("article");
            article.className = "post";
            const heading = document.createElement("h3");
            heading.appendChild(
                makeProfileLink(
                    post.author_id,
                    profileDisplayName(names.get(post.author_id)),
                    names.get(post.author_id)?.photo_url,
                    names.get(post.author_id)?.site_role,
                ),
            );
            const body = document.createElement("p");
            body.className = "post-body";
            body.textContent = post.body;
            const date = document.createElement("small");
            date.textContent = formatDate(post.created_at);
            const visibility = document.createElement("small");
            visibility.className = "post-visibility-label";
            visibility.textContent = post.visibility === "friends"
                ? " · Solo amistades"
                : " · Público";
            const commentsContainer = document.createElement("div");
            renderComments(
                commentsContainer,
                commentsByPost.get(post.id) || [],
                names,
                "post_comments",
            );
            await renderPostMedia(article, mediaByPost.get(post.id) || []);

            const { form, status } = makeCommentForm("post_comments", (commentBody) => ({
                post_id: post.id,
                author_id: currentUser.id,
                body: commentBody,
            }));
            article.append(heading, body, date, visibility, commentsContainer, status, form);
            if (isSiteAdmin) {
                const removeButton = document.createElement("button");
                removeButton.type = "button";
                removeButton.textContent = "Eliminar publicación";
                removeButton.addEventListener("click", () =>
                    removePost(post.id, status, removeButton, async () => {
                        await loadWall();
                        if (viewedProfileId) await loadProfileActivity(viewedProfileId);
                    }));
                article.appendChild(removeButton);
            }
            container.appendChild(article);
        }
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

    async function uploadProfileMedia(file) {
        const supportedTypes = {
            "image/jpeg": "jpg",
            "image/png": "png",
            "image/webp": "webp",
            "image/gif": "gif",
        };
        if (!supportedTypes[file.type] || file.size > 5 * 1024 * 1024) {
            throw new Error("Selecciona una imagen JPEG, PNG, WebP o GIF de hasta 5 MB.");
        }

        const path =
            `${currentUser.id}/media/${crypto.randomUUID()}.${supportedTypes[file.type]}`;
        const { error } = await supabase.storage.from("profile-media").upload(path, file, {
            contentType: file.type,
            upsert: false,
        });
        if (error) throw error;
        return path;
    }

    async function uploadPostMedia(postId, file, position) {
        const imageTypes = {
            "image/jpeg": "jpg",
            "image/png": "png",
            "image/webp": "webp",
            "image/gif": "gif",
        };
        const videoTypes = {
            "video/mp4": "mp4",
            "video/webm": "webm",
            "video/quicktime": "mov",
        };
        const extension = imageTypes[file.type] || videoTypes[file.type];
        if (!extension) {
            throw new Error("Selecciona imágenes JPEG, PNG, WebP, GIF o videos MP4, WebM o MOV.");
        }
        if ((imageTypes[file.type] && file.size > 10 * 1024 * 1024) ||
            (videoTypes[file.type] && file.size > 50 * 1024 * 1024)) {
            throw new Error("Las imágenes deben pesar hasta 10 MB y los videos hasta 50 MB.");
        }

        const path =
            `${currentUser.id}/posts/${postId}/${crypto.randomUUID()}.${extension}`;
        const { error } = await supabase.storage.from("post-media").upload(path, file, {
            contentType: file.type,
            upsert: false,
        });
        if (error) throw error;
        return {
            file_path: path,
            media_type: videoTypes[file.type] ? "video" : "image",
            position,
        };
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
                    : key === "profile-activity" ? byId("profile-activity-status")
                    : profileStatus;
                status.textContent = "No se pudo actualizar: " + error.message;
            });
        }, 200));
    }

    async function handleSession(user) {
        const userId = user?.id || null;
        if (userId === handledUserId) return;
        handledUserId = userId;
        if (byId("profile-editor-dialog").open) {
            byId("profile-editor-dialog").close();
        }
        if (spotifyPollTimer) clearInterval(spotifyPollTimer);
        spotifyPollTimer = null;
        spotifyPollUserId = null;
        currentUser = user;
        currentProfile = null;
        currentBirthDate = null;
        currentSpotifyProfile = null;
        viewedProfile = null;
        viewedSpotifyProfile = null;
        viewedProfileId = null;
        isSiteAdmin = false;
        profileComplete = false;

        byId("login-google").hidden = Boolean(user);
        byId("login-github").hidden = Boolean(user);
        byId("logout").hidden = !user;
        byId("post-body").disabled = !user;
        byId("post-media-files").disabled = !user;
        byId("post-visibility").disabled = !user;
        byId("publish-post").disabled = !user;
        byId("featured-comment-body").disabled = !user;
        byId("send-featured-comment").disabled = !user;
        byId("media-upload-form").hidden = !user;
        byId("follow-profile").hidden = true;
        byId("options-menu").open = false;

        if (user) {
            byId("greeting").textContent =
                "Hola, " + userDisplayName(user) + ".";
            authStatus.textContent = "Sesión iniciada.";
            try {
                currentProfile = await ensureProfile(user);
                const { data, error } = await supabase.rpc("is_site_admin");
                if (error) throw error;
                isSiteAdmin = data === true;
            } catch (error) {
                profileStatus.textContent = "No se pudo cargar el perfil: " + error.message;
            }
        } else {
            byId("greeting").textContent =
                "Inicia sesión o crea una cuenta para entrar al muro.";
            authStatus.textContent = "No has iniciado sesión.";
            byId("profile-form").reset();
            byId("auth-password").value = "";
        }

        renderProfile();
        byId("featured-form").hidden = !isSiteAdmin;
        if (user) {
            await Promise.all([
                loadProfile().catch((error) => {
                    profileStatus.textContent = "No se pudo cargar el perfil: " + error.message;
                }),
                loadUserSettings().catch((error) => {
                    byId("settings-status").textContent =
                        "No se pudo cargar la configuración: " + error.message;
                }),
                loadFeatured().catch((error) => {
                    featuredStatus.textContent = "No se pudo cargar la publicación principal: " + error.message;
                }),
                loadWall().catch((error) => {
                    wallStatus.textContent = "No se pudo cargar el muro: " + error.message;
                }),
            ]);
            fillProfileForm();
            await refreshNotificationBadge().catch((error) => {
                byId("notifications-status").textContent =
                    "No se pudo consultar el aviso de notificaciones: " + error.message;
            });
            await loadRelationships().catch((error) => {
                byId("relationship-summary").textContent =
                    "No se pudieron cargar las relaciones: " + error.message;
            });
        }
        renderRoute();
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
                if (error) byId("auth-form-status").textContent =
                    "Error al iniciar sesión: " + error.message;
            } catch (error) {
                byId("auth-form-status").textContent =
                    "Error al iniciar sesión: " + error.message;
            }
        });
    }

    byId("auth-mode-toggle").addEventListener("click", () => {
        authFormMode = authFormMode === "signin" ? "signup" : "signin";
        const signingUp = authFormMode === "signup";
        byId("auth-submit").textContent = signingUp ? "Crear cuenta" : "Iniciar sesión";
        byId("auth-mode-toggle").textContent = signingUp
            ? "¿Ya tienes cuenta? Inicia sesión"
            : "¿No tienes cuenta? Regístrate";
        byId("auth-password").autocomplete = signingUp ? "new-password" : "current-password";
        byId("auth-form-status").textContent = "";
    });

    byId("auth-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const email = byId("auth-email").value.trim();
        const password = byId("auth-password").value;
        const button = byId("auth-submit");
        button.disabled = true;
        byId("auth-form-status").textContent = authFormMode === "signup"
            ? "Creando cuenta..."
            : "Iniciando sesión...";
        try {
            if (authFormMode === "signup") {
                const { data, error } = await supabase.auth.signUp({
                    email,
                    password,
                    options: {
                        emailRedirectTo: window.location.origin + window.location.pathname,
                    },
                });
                if (error) throw error;
                byId("auth-form-status").textContent = data.session
                    ? "Cuenta creada. Ya puedes entrar al muro."
                    : "Cuenta creada. Revisa tu correo para confirmar el registro.";
            } else {
                const { error } = await supabase.auth.signInWithPassword({ email, password });
                if (error) throw error;
                byId("auth-form-status").textContent = "Sesión iniciada.";
            }
        } catch (error) {
            byId("auth-form-status").textContent =
                (authFormMode === "signup" ? "No se pudo crear la cuenta: " : "No se pudo iniciar sesión: ") +
                error.message;
        } finally {
            button.disabled = false;
        }
    });

    byId("logout").addEventListener("click", async () => {
        const { error } = await supabase.auth.signOut();
        if (error) authStatus.textContent = "Error al cerrar sesión: " + error.message;
    });

    byId("edit-profile").addEventListener("click", () => {
        if (!currentUser || !profileComplete) return;
        fillProfileForm();
        byId("profile-editor-title").textContent = "Editar perfil";
        byId("close-profile-editor").hidden = false;
        byId("profile-editor-dialog").showModal();
    });
    byId("close-profile-editor").addEventListener("click", () => {
        if (profileComplete) byId("profile-editor-dialog").close();
    });
    byId("profile-setup-logout").addEventListener("click", async () => {
        const { error } = await supabase.auth.signOut();
        if (error) {
            byId("profile-editor-status").textContent =
                "No se pudo cerrar sesión: " + error.message;
        }
    });
    byId("profile-editor-dialog").addEventListener("cancel", (event) => {
        if (!profileComplete) event.preventDefault();
    });

    byId("profile-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!currentUser) return;

        const username = byId("profile-username-input").value.trim();
        const displayName = byId("profile-name-input").value.trim();
        const bio = byId("profile-bio-input").value.trim();
        const education = byId("profile-education-input").value.trim();
        const work = byId("profile-work-input").value.trim();
        const birthDate = byId("profile-birth-date-input").value || null;
        const gender = byId("profile-gender-input").value;
        const photoField = byId("avatar-url");
        const backgroundField = byId("background-url");
        const photoUrl = safeHttpsUrl(photoField.value.trim());
        const backgroundUrl = safeHttpsUrl(backgroundField.value.trim());
        if (!/^[a-z0-9_]{3,24}$/.test(username) ||
            displayName.length > 40 || bio.length > 300 ||
            education.length > 120 || work.length > 120 ||
            !birthDate || birthDate > byId("profile-birth-date-input").max ||
            !gender ||
            (photoField.value && !photoUrl) ||
            (backgroundField.value && !backgroundUrl)) {
            byId("profile-editor-status").textContent =
                "Revisa el nombre de usuario, la fecha, el género y las URL de imágenes HTTPS.";
            return;
        }
        try {
            parseProfileCss(byId("profile-css-input").value);
        } catch (error) {
            byId("profile-editor-status").textContent = error.message;
            return;
        }

        const button = byId("save-profile");
        button.disabled = true;
        byId("profile-editor-status").textContent = "Guardando perfil...";
        try {
            const uploadedPhoto = await uploadProfileImage(byId("avatar-file").files[0], "avatar");
            const uploadedBackground =
                await uploadProfileImage(byId("background-file").files[0], "background");
            const { error: profileError } = await supabase.from("profiles").update({
                username,
                display_name: displayName,
                bio,
                education,
                work,
                gender,
                photo_url: uploadedPhoto || photoUrl,
                background_url: uploadedBackground || backgroundUrl,
                font: byId("profile-font").value,
                custom_css: byId("profile-css-input").value.trim(),
                updated_at: new Date().toISOString(),
            }).eq("id", currentUser.id);
            if (profileError) throw profileError;
            const { error: privateError } = await supabase.from("profile_private").upsert({
                user_id: currentUser.id,
                birth_date: birthDate,
            });
            if (privateError) throw privateError;

            await loadProfile();
            viewedProfile = currentProfile;
            viewedSpotifyProfile = currentSpotifyProfile;
            viewedProfileId = currentUser.id;
            byId("avatar-file").value = "";
            byId("background-file").value = "";
            renderProfile();
            await loadProfileActivity(currentUser.id);
            byId("profile-editor-status").textContent = "Perfil guardado.";
            if (profileComplete) byId("profile-editor-dialog").close();
            renderRoute();
        } catch (error) {
            byId("profile-editor-status").textContent =
                "No se pudo guardar el perfil: " + error.message;
        } finally {
            button.disabled = false;
        }
    });

    byId("media-upload-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!currentUser || !profileComplete || currentUser.id !== viewedProfileId) return;
        const file = byId("media-file").files[0];
        if (!file) return;
        const button = byId("upload-media");
        button.disabled = true;
        byId("media-status").textContent = "Subiendo imagen...";
        let filePath;
        try {
            filePath = await uploadProfileMedia(file);
            const { error } = await supabase.from("profile_media").insert({
                user_id: currentUser.id,
                file_path: filePath,
                caption: byId("media-caption").value.trim(),
            });
            if (error) {
                const { error: cleanupError } = await supabase.storage
                    .from("profile-media").remove([filePath]);
                if (cleanupError) {
                    throw new Error(`${error.message} No se pudo limpiar el archivo: ${cleanupError.message}`);
                }
                throw error;
            }
            byId("media-file").value = "";
            byId("media-caption").value = "";
            byId("media-status").textContent = "Imagen agregada al perfil.";
            await loadProfileActivity(currentUser.id);
        } catch (error) {
            byId("media-status").textContent = "No se pudo subir la imagen: " + error.message;
        } finally {
            button.disabled = false;
        }
    });

    byId("post-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = byId("post-body").value.trim();
        const files = [...byId("post-media-files").files];
        if (!currentUser || (!body && files.length === 0)) return;
        if (files.length > 4) {
            wallStatus.textContent = "Puedes adjuntar hasta 4 archivos por publicación.";
            return;
        }

        const button = byId("publish-post");
        button.disabled = true;
        let postId = null;
        const uploadedPaths = [];
        try {
            const { data: post, error } = await supabase.from("posts").insert({
                author_id: currentUser.id,
                body,
                visibility: byId("post-visibility").value,
            }).select("id").single();
            if (error) throw error;
            postId = post.id;

            const mediaRows = [];
            for (let position = 0; position < files.length; position++) {
                const media = await uploadPostMedia(postId, files[position], position);
                uploadedPaths.push(media.file_path);
                mediaRows.push({
                    post_id: postId,
                    user_id: currentUser.id,
                    ...media,
                });
            }
            if (mediaRows.length) {
                const { error: mediaError } = await supabase
                    .from("post_media")
                    .insert(mediaRows);
                if (mediaError) throw mediaError;
            }

            byId("post-body").value = "";
            byId("post-media-files").value = "";
            wallStatus.textContent = "Publicación guardada.";
            await loadWall();
        } catch (error) {
            const cleanupErrors = [];
            if (uploadedPaths.length) {
                const { error: storageCleanupError } = await supabase.storage
                    .from("post-media").remove(uploadedPaths);
                if (storageCleanupError) cleanupErrors.push(storageCleanupError.message);
            }
            if (postId) {
                const { error: postCleanupError } = await supabase.from("posts")
                    .delete().eq("id", postId);
                if (postCleanupError) cleanupErrors.push(postCleanupError.message);
            }
            wallStatus.textContent = "No se pudo publicar: " + error.message +
                (cleanupErrors.length
                    ? " No se pudo limpiar todo: " + cleanupErrors.join("; ")
                    : "");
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

    byId("profile-nav-avatar").addEventListener("click", () => {
        if (currentUser) openPublicProfile(currentUser.id);
    });
    byId("profile-avatar-button").addEventListener("click", () => {
        if (currentUser) openPublicProfile(currentUser.id);
    });
    byId("back-to-home").addEventListener("click", () => {
        window.location.hash = "home";
    });
    byId("my-profile-link").addEventListener("click", (event) => {
        event.preventDefault();
        if (currentUser) openPublicProfile(currentUser.id);
    });
    window.addEventListener("hashchange", renderRoute);

    const channel = supabase.channel("foxvtblog-updates")
        .on("postgres_changes", { event: "*", schema: "public", table: "posts" },
            () => {
                scheduleRefresh("wall", loadWall);
                if (viewedProfileId) {
                    scheduleRefresh("profile-activity", () => loadProfileActivity(viewedProfileId));
                }
            })
        .on("postgres_changes", { event: "*", schema: "public", table: "post_comments" },
            () => {
                scheduleRefresh("wall", loadWall);
                if (viewedProfileId) {
                    scheduleRefresh("profile-activity", () => loadProfileActivity(viewedProfileId));
                }
            })
        .on("postgres_changes", { event: "*", schema: "public", table: "post_media" },
            () => {
                scheduleRefresh("wall", loadWall);
                if (viewedProfileId) {
                    scheduleRefresh("profile-activity", () => loadProfileActivity(viewedProfileId));
                }
            })
        .on("postgres_changes", { event: "*", schema: "public", table: "follows" },
            () => {
                if (!currentUser) return;
                loadRelationships().catch((error) => {
                    byId("relationship-summary").textContent =
                        "No se pudieron cargar las relaciones: " + error.message;
                });
                if (viewedProfileId && viewedProfileId !== currentUser.id) {
                    refreshFollowButton(viewedProfileId).catch((error) => {
                        byId("follow-status").textContent =
                            "No se pudo actualizar el seguimiento: " + error.message;
                    });
                }
            })
        .on("postgres_changes", { event: "*", schema: "public", table: "notifications" },
            () => {
                if (!currentUser) return;
                refreshNotificationBadge().catch((error) => {
                    byId("notifications-status").textContent =
                        "No se pudo consultar el aviso de notificaciones: " + error.message;
                });
                if (byId("options-menu").open &&
                    !byId("options-notifications").hidden) {
                    loadNotifications();
                }
            })
        .on("postgres_changes", { event: "*", schema: "public", table: "featured_comments" },
            () => {
                scheduleRefresh("featured", loadFeatured);
                if (viewedProfileId) {
                    scheduleRefresh("profile-activity", () => loadProfileActivity(viewedProfileId));
                }
            })
        .on("postgres_changes", { event: "*", schema: "public", table: "featured_posts" },
            () => scheduleRefresh("featured", loadFeatured))
        .on("postgres_changes", { event: "*", schema: "public", table: "profiles" },
            () => {
                scheduleRefresh("wall", loadWall);
                scheduleRefresh("featured", loadFeatured);
                if (currentUser) {
                    scheduleRefresh("profile", loadProfile);
                    if (viewedProfileId) {
                        scheduleRefresh("profile-activity", () => loadViewedProfile(viewedProfileId));
                    }
                }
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
    renderRoute();

    const spotifyResult = new URLSearchParams(window.location.search).get("spotify");
    if (spotifyResult === "connected") {
        byId("music-status").textContent = "Spotify conectado; actualizando música...";
        history.replaceState({}, document.title, window.location.pathname);
    } else if (spotifyResult) {
        byId("music-status").textContent =
            "No se pudo conectar Spotify (" + spotifyResult + ").";
    }
}
