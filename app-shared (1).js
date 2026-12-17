  const supabaseClient = window.supabase?.createClient
    ? window.supabase.createClient(
        "https://dbinjblyliqhvwxzitbq.supabase.co",
        "sb_publishable__EpTmaj0rtsvZ00p8m-G7w_-fC7TqrC"
      )
    : null;

    let registeredMembers = [];
    let deletedMembers = new Set();

    function isValidMemberName(rawName) {
      const username = String(rawName || "").trim();
      return username.length >= 1 && username.length <= 32 &&
        username.toLowerCase() !== "membre" &&
        /^[\p{L}\p{N}_. -]+$/u.test(username);
    }

    let memberDirectoryLoadVersion = 0;

    function renderMemberDirectory() {
      renderProfileDeleteSelect();
      renderSidebarLists();
      renderMembersDropdown();
    }

    async function loadMemberDirectory() { if (!supabaseClient) return false;
      const requestVersion = ++memberDirectoryLoadVersion;
      try {
        const [membersResult, deletedResult] = await Promise.all([
          supabaseClient.from("members").select("username").order("username", { ascending: true }),
          supabaseClient.from("deleted_members").select("username_normalized")
        ]);
        if (requestVersion !== memberDirectoryLoadVersion) return false;
        if (membersResult.error || deletedResult.error) {
          const error = membersResult.error || deletedResult.error;
          console.error("Impossible de charger la liste des profils :", error.message);
          return false;
        }

        deletedMembers = new Set(
          (deletedResult.data || [])
            .map((member) => String(member.username_normalized || "").trim().toLowerCase())
            .filter(Boolean)
        );
        registeredMembers = (membersResult.data || [])
          .map((member) => String(member.username || "").trim())
          .filter((name) => name && !deletedMembers.has(name.toLowerCase()));
        renderMemberDirectory();
        return true;
      } catch (error) {
        if (requestVersion === memberDirectoryLoadVersion) {
          console.error("Impossible de charger la liste des profils :", error);
        }
        return false;
      }
    }

    async function loadRegisteredMembers() {
      return loadMemberDirectory();
    }

    async function loadDeletedMembers() {
      return loadMemberDirectory();
    }

    async function registerMemberName(rawName) {
      const username = String(rawName || "").trim();
      const usernameNormalized = username.toLowerCase();
      if (!isValidMemberName(username)) {
        return { ok: false, message: "Pseudo invalide : 1 à 32 lettres, chiffres, espaces, points, tirets ou soulignements." };
      }
      if (!supabaseClient) return { ok: false, message: "Supabase est indisponible." }; try {
        const { data: rpcData, error: rpcError } = await supabaseClient.rpc("register_member_name", {
          p_username: username
        });
        let data = rpcData;
        if (rpcError) {
          const missingRegistrationFunction = rpcError.code === "PGRST202" ||
            /could not find the function public\.register_member_name/i.test(rpcError.message || "");
          if (!missingRegistrationFunction) {
            console.error("Impossible de réserver le pseudo :", rpcError);
            const message = rpcError.code === "23505"
              ? "Ce pseudo est déjà utilisé."
              : rpcError.code === "23514"
                ? "Ce pseudo n’a pas pu être réservé."
                : rpcError.code === "22023"
                  ? "Le pseudo est invalide. Utilise de 1 à 32 lettres, chiffres, espaces, points, tirets ou soulignements."
                  : rpcError.code === "42501"
                    ? "La réservation du pseudo est indisponible. Réessaie plus tard."
                    : rpcError.message || "Erreur Supabase.";
            return { ok: false, message };
          }

          console.warn("La fonction de réservation est absente; tentative avec l’ancienne règle d’insertion publique.");
          const { error: insertError } = await supabaseClient
            .from("members")
            .upsert(
              { username, username_normalized: usernameNormalized },
              { onConflict: "username_normalized", ignoreDuplicates: true }
            );
          if (insertError) {
            console.error("Impossible d’enregistrer le pseudo avec l’ancienne configuration :", insertError);
            const message = insertError.code === "23514"
              ? "Ce pseudo a été supprimé et ne peut pas encore être réutilisé. La mise à jour Supabase est nécessaire."
              : insertError.code === "42501"
                ? "La base Supabase doit être mise à jour avant de pouvoir enregistrer ce pseudo."
                : insertError.message || "Erreur Supabase.";
            return { ok: false, message };
          }
          data = usernameNormalized;
        }
        if (typeof data !== "string" || data.toLowerCase() !== usernameNormalized) {
          return { ok: false, message: "La réservation du pseudo n’a pas été confirmée." };
        }
        memberDirectoryLoadVersion += 1;
        clearPendingProfileRegistration(usernameNormalized);
        deletedMembers.delete(usernameNormalized);
        registeredMembers = registeredMembers.filter((name) => name.toLowerCase() !== usernameNormalized);
        registeredMembers.push(username);
        registeredMembers.sort((a, b) => a.localeCompare(b, "fr"));
        renderProfileDeleteSelect();
        renderSidebarLists();
        renderMembersDropdown();
        return { ok: true, message: "" };
      } catch (error) {
        console.error("Impossible de réserver le pseudo :", error);
        return { ok: false, message: error?.message || "Erreur inattendue." };
      }
    }

    function subscribeToMemberChanges() {
      if (!CLOUD_POSTS_ENABLED) return;
      supabaseClient
        .channel("members-sidebar-live")
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "members"
        }, loadMemberDirectory)
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "deleted_members"
        }, loadMemberDirectory)
        .subscribe();
    }
    const STORAGE_KEY = "crf_annonces_v1";
    const DELETED_IDS_KEY = "crf_deleted_ids_v1";
    const SETTINGS_KEY = "crof_settings_v1";
    const deletedPostIds = (() => {
      try { return new Set(JSON.parse(localStorage.getItem(DELETED_IDS_KEY) || "[]")); }
      catch { return new Set(); }
    })();
    const PROFILE_KEY = "crf_profil_v1_unknown";
    const PROFILE_REGISTRATION_PENDING_KEY = "crf_profile_registration_pending_v1";
    const MAX_PERSIST_FILE_BYTES = 1.5 * 1024 * 1024;
    const MAX_COVER_FILE_BYTES = 3 * 1024 * 1024;

    function getPostDeduplicationIdentity(post) {
      const normalize = (value) => String(value || "")
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+/g, " ")
        .trim()
        .toLowerCase();
      return JSON.stringify([
        normalize(post.date),
        normalize(post.titre || post.sujet),
        normalize(post.sujet),
        normalize(post.texte)
      ]);
    }

    async function createPostId(identity) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
      const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return `actu-${hex}`;
    }

    function getPostPublishedTimestamp(post) {
      const publishedAt = Date.parse(String(post?.publishedAt || post?.created_at || ""));
      if (Number.isFinite(publishedAt)) return publishedAt;
      const legacyIdTimestamp = /^actu-(\d{13})$/.exec(String(post?.id || ""));
      if (legacyIdTimestamp) return Number(legacyIdTimestamp[1]);
      const postDate = Date.parse(`${String(post?.date || "")}T00:00:00Z`);
      return Number.isFinite(postDate) ? postDate : 0;
    }

    function sortPostsNewestFirst(posts) {
      return posts.sort((a, b) =>
        getPostPublishedTimestamp(b) - getPostPublishedTimestamp(a) ||
        String(b.id || "").localeCompare(String(a.id || ""))
      );
    }

    function getLocalToday() {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, "0");
      const d = String(now.getDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }

    function eventCountdown(eventDate, todayStr) {
      const raw = String(eventDate || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "";
      const event = new Date(raw + "T00:00:00");
      const today = new Date(String(todayStr || getLocalToday()) + "T00:00:00");
      const days = Math.round((event - today) / 86400000);
      if (Number.isNaN(days)) return "";
      if (days < 0) return "Terminé";
      if (days === 0) return "C'est aujourd'hui ! 🎉";
      if (days === 1) return "Demain !";
      return `Dans ${days} jours`;
    }

    function formatDateFR(isoDate) {
      const raw = String(isoDate || "").trim();
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
      if (!match) return raw || "Date inconnue";
      const [, year, month, day] = match;
      return `${day}/${month}/${year}`;
    }

    function normalizeExternalSite(rawUrl) {
      const s = String(rawUrl || "").trim();
      if (!s) return "";
      if (/^https?:\/\//i.test(s)) return s;
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(s)) return `https://${s}`;
      return "";
    }

    const sessionBlobUrls = new Map();
    let draftCoverDataUrl = "";
    let draftAttachmentDataUrl = "";
    let lastFileStatusMessage = "";

    function revokeBlobUrl(key) {
      const k = String(key ?? "");
      const existing = sessionBlobUrls.get(k);
      if (existing) {
        URL.revokeObjectURL(existing);
        sessionBlobUrls.delete(k);
      }
    }

    function revokeAllBlobUrls() {
      for (const [key] of sessionBlobUrls.entries()) {
        revokeBlobUrl(key);
      }
    }

    function sanitizeStoredPosts(list) {
      if (!Array.isArray(list)) return [];
      return list.filter((p) => {
        if (!p || typeof p !== "object") return false;
        const id = String(p.id || "");
        const membre = String(p.membre || p.auteur || "").trim();
        const titre = String(p.titre || "").trim();
        const isSeedExample =
          (id === "1" && membre === "Lucas" && titre.toLowerCase().includes("châssis")) ||
          (id === "2" && membre === "Emma" && titre.toLowerCase().includes("capteur")) ||
          (id === "3" && membre === "Noah" && titre.toLowerCase().includes("alimentation"));
        return !isSeedExample;
      });
    }

    function createArthurPdfArticle() {
      return {
        id: "arthur-fast-eurobot-junior-2027",
        date: "2026-12-08",
        titre: "ARTHUR : diagramme FAST — Eurobot Junior 2027",
        sujet: "Les fonctions du robot ARTHUR et les solutions techniques prévues pour accomplir sa mission.",
        membre: "Tony",
        tags: ["Arthur", "Eurobot Junior", "diagramme FAST", "robotique", "conception"],
        texte: "Ce document présente le diagramme FAST du robot ARTHUR pour Eurobot Junior 2027. Il détaille ses fonctions principales, notamment le déplacement, le tir, la manipulation des pierres et la gestion du Graal, ainsi que les solutions techniques prévues. Le PDF contient deux pages.",
        fichier: { nom: "FastArthur.pdf", taille: 52195, href: "./FastArthur.pdf" },
        infos: []
      };
    }

    function loadInitialPosts() {
      const demoFlag = "crf_robotique_demo_seed_v1";
      const arthurPdfFlag = "crf_arthur_fast_pdf_seed_v1";
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw === null ? [] : JSON.parse(raw);
        let cleaned = sanitizeStoredPosts(parsed);
        cleaned = cleaned.filter((p) => String(p.id) !== DEMO_POST_ID);
        if (!localStorage.getItem(demoFlag) || (Array.isArray(parsed) && cleaned.length !== parsed.length)) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
          localStorage.setItem(demoFlag, "1");
        }
        if (!localStorage.getItem(arthurPdfFlag)) {
          if (!cleaned.some((p) => String(p.id) === "arthur-fast-eurobot-junior-2027")) {
            cleaned.unshift(createArthurPdfArticle());
          }
          localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
          localStorage.setItem(arthurPdfFlag, "1");
        }
        return cleaned;
      } catch {
        return [];
      }
    }
    const DEMO_POST_ID = "robotique-atelier-decouverte-2026";
    const POSTS = sortPostsNewestFirst(loadInitialPosts());// ===== Synchronisation des annonces via Supabase =====
const CLOUD_POSTS_ENABLED = typeof supabaseClient !== "undefined" && Boolean(supabaseClient);
let cloudSyncTimer = null;
let authenticatedAdmin = null;
let adminAuthCheckVersion = 0;
const adminUsernames = new Set();
let adminManageInFlight = false;
const deletingPostIds = new Set();
const deletingMemberNames = new Set();

// Annonces publiées ou modifiées depuis cet appareil : leur créateur peut les modifier.
const MY_POSTS_KEY = "crof_my_posts_v1";
const myPostIds = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(MY_POSTS_KEY) || "[]").map(String)); }
  catch { return new Set(); }
})();
function markMyPost(postId) {
  myPostIds.add(String(postId));
  try { localStorage.setItem(MY_POSTS_KEY, JSON.stringify([...myPostIds])); } catch {}
}

// Modifications faites hors compte admin : protégées contre l'écrasement par le serveur sur cet appareil.
const CREATOR_EDITED_KEY = "crof_creator_edited_v1";
const creatorEditedIds = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(CREATOR_EDITED_KEY) || "[]").map(String)); }
  catch { return new Set(); }
})();
function persistCreatorEditedIds() {
  try { localStorage.setItem(CREATOR_EDITED_KEY, JSON.stringify([...creatorEditedIds])); } catch {}
}

function isAdminMembre() {
  return Boolean(authenticatedAdmin);
}

// Annonces supprimées : "pierres tombales" pour empêcher toute résurrection
const PENDING_SYNC_KEY = "crf_pending_sync_ids_v1";
const pendingSyncIds = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(PENDING_SYNC_KEY) || "[]").map(String)); }
  catch { return new Set(); }
})();
function persistPendingSyncIds() {
  try { localStorage.setItem(PENDING_SYNC_KEY, JSON.stringify([...pendingSyncIds])); }
  catch (error) { console.warn("Synchronisation en attente non sauvegardée :", error); }
}
function markPostDeleted(postId) {
  const id = String(postId);
  deletedPostIds.add(id);
  pendingSyncIds.delete(id);
  try { localStorage.setItem(DELETED_IDS_KEY, JSON.stringify([...deletedPostIds])); } catch {}
  persistPendingSyncIds();
}

function scheduleCloudPostsSync(postIds = []) {
  if (!CLOUD_POSTS_ENABLED) return;
  for (const postId of postIds) {
    const id = String(postId);
    if (!deletedPostIds.has(id)) pendingSyncIds.add(id);
  }
  persistPendingSyncIds();
  if (!pendingSyncIds.size) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(cloudReconcilePosts, 800);
}

async function cloudReconcilePosts() {
  if (!CLOUD_POSTS_ENABLED) return;
  for (const postId of [...pendingSyncIds]) {
    if (deletedPostIds.has(postId)) {
      pendingSyncIds.delete(postId);
      persistPendingSyncIds();
      continue;
    }
    const post = POSTS.find((item) => String(item.id) === postId);
    if (!post) continue;
    const result = !isAdminMembre() && /^actu-[0-9a-f]{64}$/.test(postId)
      ? await cloudPublishPost(post)
      : await cloudUpsertPost(post);
    if (result.duplicate) {
      const upsertResult = await cloudUpsertPost(post);
      if (!upsertResult.ok) {
        console.warn("Sync annonce interrompue :", upsertResult.message);
        break;
      }
      pendingSyncIds.delete(postId);
      persistPendingSyncIds();
      scheduleCloudPostsReload(0);
      continue;
    }
    if (!result.ok) {
      console.warn("Sync annonce interrompue :", result.message);
      break;
    }
    pendingSyncIds.delete(postId);
    persistPendingSyncIds();
  }
}

// Envoie les annonces locales en attente vers le serveur.
async function cloudUpsertPost(post) {
  if (!CLOUD_POSTS_ENABLED || !post) {
    return { ok: false, message: "Synchronisation Supabase indisponible." };
  }
  try {
    const postId = String(post.id);
    const { error: writeError } = await supabaseClient.from("posts")
      .upsert({ id: postId, data: post }, { onConflict: "id" });
    if (writeError) {
      console.error("Publication Supabase refusée :", writeError);
      return { ok: false, message: writeError.message || "Erreur Supabase inconnue." };
    }
    return { ok: true, message: "" };
  } catch (error) {
    console.error("Publication Supabase impossible :", error);
    return { ok: false, message: error?.message || "Erreur réseau." };
  }
}

async function cloudPublishPost(post) {
  if (!CLOUD_POSTS_ENABLED || !post) {
    return { ok: false, message: "Synchronisation Supabase indisponible." };
  }
  try {
    const { error } = await supabaseClient.rpc("publish_member_post", {
      p_username: post.membre,
      p_post_id: String(post.id),
      p_data: post
    });
    if (error) {
      const missingFunction = error.code === "PGRST202" ||
        /could not find the function public\.publish_member_post/i.test(error.message || "");
      if (missingFunction) {
        const registration = await registerMemberName(post.membre);
        if (!registration.ok) return registration;
        return cloudUpsertPost(post);
      }
      if (error.code === "23505") {
        return { ok: false, duplicate: true, message: "Cette annonce a déjà été publiée." };
      }
      return { ok: false, invalidMember: error.code === "22023", message: error.message || "Erreur Supabase." };
    }

    const username = String(post.membre || "").trim();
    const normalizedUsername = username.toLowerCase();
    deletedMembers.delete(normalizedUsername);
    registeredMembers = registeredMembers.filter((name) => name.toLowerCase() !== normalizedUsername);
    registeredMembers.push(username);
    registeredMembers.sort((a, b) => a.localeCompare(b, "fr"));
    renderProfileDeleteSelect();
    renderSidebarLists();
    renderMembersDropdown();
    return { ok: true, message: "" };
  } catch (error) {
    return { ok: false, message: error?.message || "Erreur réseau." };
  }
}

async function cloudDeletePostById(postId) {
  if (!isAdminMembre()) {
    return { ok: false, message: "Suppression réservée à l’administrateur connecté." };
  }
  if (!CLOUD_POSTS_ENABLED) return { ok: false, message: "Supabase est indisponible." };
  try {
    const { error } = await supabaseClient.rpc("admin_delete_post", {
      p_post_id: String(postId)
    });
    if (error) return { ok: false, message: error.message || "Erreur Supabase." };
    pendingSyncIds.delete(String(postId));
    persistPendingSyncIds();
    return { ok: true, message: "" };
  } catch (error) {
    console.error("Suppression serveur du blog impossible :", error);
    return { ok: false, message: error?.message || "Erreur réseau." };
  }
}

async function cloudDeleteAllPosts() {
  if (!isAdminMembre()) {
    return { ok: false, message: "Suppression réservée à l’administrateur connecté." };
  }
  if (!CLOUD_POSTS_ENABLED) return { ok: false, message: "Supabase est indisponible." };
  try {
    const { error } = await supabaseClient.rpc("admin_delete_all_posts");
    if (error) return { ok: false, message: error.message || "Erreur Supabase." };
    pendingSyncIds.clear();
    persistPendingSyncIds();
    return { ok: true, message: "" };
  } catch (error) {
    console.error("Suppression serveur des blogs impossible :", error);
    return { ok: false, message: error?.message || "Erreur réseau." };
  }
}

async function cloudDeleteMember(usernameNormalized) {
  if (!isAdminMembre()) {
    return { ok: false, deleted: false, message: "Suppression réservée à l’administrateur connecté." };
  }
  if (!CLOUD_POSTS_ENABLED) {
    return { ok: false, deleted: false, message: "Supabase est indisponible." };
  }
  try {
    const { data, error } = await supabaseClient.rpc("admin_delete_member", {
      p_username_normalized: usernameNormalized
    });
    if (error) return { ok: false, deleted: false, message: error.message || "Erreur Supabase." };
    return { ok: true, deleted: Boolean(data), message: "" };
  } catch (error) {
    console.error("Suppression serveur du membre impossible :", error);
    return { ok: false, deleted: false, message: error?.message || "Erreur réseau." };
  }
}

// Récupère les annonces du serveur et fusionne avec le local
let cloudLoadInFlight = false;
let cloudLoadPending = false;
let cloudLoadPendingFull = false;
let cloudLastCreatedAt = "";
async function cloudLoadPosts(latestOnly = false) {
  if (!CLOUD_POSTS_ENABLED) return;
  if (cloudLoadInFlight) {
    cloudLoadPending = true;
    if (!latestOnly) cloudLoadPendingFull = true;
    return;
  }
  cloudLoadInFlight = true;
  try {
    let cloudRows = [];
    let feedRpcAvailable = true;
    // Le RPC get_posts_page plafonne chaque page a 20 lignes (least(p_limit, 20)) :
    // demander plus ne sert a rien et une page incomplete est normale. Il faut donc
    // boucler par pages de 20 jusqu'a recevoir une page non pleine pour tout charger.
    const pageSize = 20;
    const maxPages = 500;
    let offset = 0;
    let pagesFetched = 0;
    do {
      const { data: page, error: pageError } = await supabaseClient.rpc("get_posts_page", {
        p_offset: latestOnly ? 0 : offset,
        p_limit: pageSize,
        p_after: latestOnly && cloudLastCreatedAt ? cloudLastCreatedAt : null
      });
      if (pageError) {
        const missingFeedFunction = pageError.code === "PGRST202" ||
          /could not find the function public\.get_posts_page/i.test(pageError.message || "");
        if (missingFeedFunction) {
          feedRpcAvailable = false;
          break;
        }
        throw pageError;
      }
      const rows = page || [];
      cloudRows.push(...rows);
      pagesFetched += 1;
      if (latestOnly || rows.length < pageSize || pagesFetched >= maxPages) break;
      offset += rows.length;
    } while (true);

    if (!feedRpcAvailable) {
      const fallbackPageSize = 1000;
      let fallbackOffset = 0;
      while (true) {
        let postsQuery = supabaseClient.from("posts").select("id, data, created_at");
        if (latestOnly && cloudLastCreatedAt) {
          postsQuery = postsQuery.gt("created_at", cloudLastCreatedAt).order("created_at", { ascending: true });
        } else if (latestOnly) {
          postsQuery = postsQuery.order("created_at", { ascending: false }).limit(fallbackPageSize);
        } else {
          postsQuery = postsQuery.order("created_at", { ascending: true })
            .range(fallbackOffset, fallbackOffset + fallbackPageSize - 1);
        }
        const { data, error } = await postsQuery;
        if (error) { console.warn("Chargement annonces serveur :", error.message); return; }
        const rows = data || [];
        cloudRows.push(...rows);
        if (latestOnly || rows.length < fallbackPageSize) break;
        fallbackOffset += rows.length;
      }
    }
    if (!cloudRows.length) {
      if (!latestOnly) scheduleCloudPostsSync(POSTS.map((post) => post.id));
      return;
    }
    for (const row of cloudRows) {
      const createdAt = String(row?.created_at || "");
      if (createdAt && (!cloudLastCreatedAt || Date.parse(createdAt) > Date.parse(cloudLastCreatedAt))) {
        cloudLastCreatedAt = createdAt;
      }
    }
    const cloud = cloudRows
      .filter((row) => row?.data && typeof row.data === "object" && !Array.isArray(row.data))
      .map((row) => ({
        ...row.data,
        publishedAt: row.data.publishedAt || row.created_at || ""
      }));
    let changed = false;
    let clearedDeletedPostIds = false;
    const previousOrder = POSTS.map((post) => String(post.id)).join("\n");
    const byId = new Map(POSTS.map((p, i) => [String(p.id), i]));
    for (const p of cloud) {
      const idStr = String(p.id);
      if (idStr === DEMO_POST_ID) continue;
      if (deletedPostIds.has(idStr)) {
        if (deletingPostIds.has(idStr)) continue;
        deletedPostIds.delete(idStr);
        clearedDeletedPostIds = true;
      }
      if (byId.has(idStr)) {
        if (!isAdminMembre() && creatorEditedIds.has(idStr)) continue;
        if (!pendingSyncIds.has(idStr) && JSON.stringify(POSTS[byId.get(idStr)]) !== JSON.stringify(p)) {
          POSTS[byId.get(idStr)] = p;
          changed = true;
        }
      } else {
        POSTS.push(p);
        byId.set(idStr, POSTS.length - 1);
        changed = true;
      }
    }
    if (clearedDeletedPostIds) {
      try { localStorage.setItem(DELETED_IDS_KEY, JSON.stringify([...deletedPostIds])); }
      catch (storageError) { console.warn("Marques de suppression périmées non nettoyées :", storageError); }
    }
    sortPostsNewestFirst(POSTS);
    if (previousOrder !== POSTS.map((post) => String(post.id)).join("\n")) changed = true;
    if (!latestOnly) {
      const cloudIds = new Set(cloud.map((post) => String(post.id)));
      for (const post of POSTS) {
        const postId = String(post.id);
        if (!cloudIds.has(postId) && !deletedPostIds.has(postId)) pendingSyncIds.add(postId);
      }
      persistPendingSyncIds();
    }
    if (changed) {
      rerenderAllViews();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(POSTS)); }
      catch (storageError) { console.warn("Articles serveur chargés, mais sauvegarde locale impossible :", storageError); }
    }
    if (!latestOnly) scheduleCloudPostsSync();
    void prefetchPostAttachments();
  } catch (e) { console.warn("Chargement annonces serveur :", e); }
  finally {
    cloudLoadInFlight = false;
    if (cloudLoadPending) {
      cloudLoadPending = false;
      const fullReload = cloudLoadPendingFull;
      cloudLoadPendingFull = false;
      scheduleCloudPostsReload(0, !fullReload);
    }
  }
}

function rerenderAllViews() {
  if (typeof renderProfileDeleteSelect === "function") renderProfileDeleteSelect();
  if (typeof renderMembersDropdown === "function") renderMembersDropdown();
  if (typeof renderSidebarLists === "function") renderSidebarLists();
  if (typeof renderTagsBar === "function") renderTagsBar();
  if (typeof renderFeed === "function") renderFeed();
  if (typeof state !== "undefined" && state && state.activeMemberPage && typeof renderMemberPage === "function") renderMemberPage();
  if (typeof syncProfileUI === "function") syncProfileUI();
}

function scheduleCloudPostsReload(delay = 150, latestOnly = false) {
  if (!CLOUD_POSTS_ENABLED) return;
  clearTimeout(cloudLoadTimer);
  cloudLoadTimer = setTimeout(() => { void cloudLoadPosts(latestOnly); }, delay);
}

function mergeRealtimePostRow(row) {
  if (!row?.data || typeof row.data !== "object" || Array.isArray(row.data)) return false;
  const post = { ...row.data, id: String(row.data.id || row.id || ""), publishedAt: row.data.publishedAt || row.created_at || "" };
  if (!post.id || deletedPostIds.has(post.id) || deletingPostIds.has(post.id)) return true;
  const index = POSTS.findIndex((item) => String(item.id) === post.id);
  if (index >= 0 && pendingSyncIds.has(post.id)) return true;
  if (index >= 0 && !isAdminMembre() && creatorEditedIds.has(post.id)) return true;
  if (index >= 0 && JSON.stringify(POSTS[index]) === JSON.stringify(post)) return true;
  if (index >= 0) POSTS[index] = post;
  else POSTS.push(post);
  const createdAt = String(row.created_at || "");
  if (createdAt && (!cloudLastCreatedAt || Date.parse(createdAt) > Date.parse(cloudLastCreatedAt))) {
    cloudLastCreatedAt = createdAt;
  }
  sortPostsNewestFirst(POSTS);
  rerenderAllViews();
  requestAnimationFrame(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(POSTS)); }
    catch (storageError) { console.warn("Articles serveur chargés, mais sauvegarde locale impossible :", storageError); }
  });
  return true;
}

// Mise à jour en temps réel quand un autre membre ajoute ou modifie une annonce
const realtimePostLoads = new Set();

function removeRealtimePost(postId) {
  const id = String(postId || "");
  if (!id) return;
  markPostDeleted(id);
  const index = POSTS.findIndex((post) => String(post.id) === id);
  if (index >= 0) {
    const [removed] = POSTS.splice(index, 1);
    revokeBlobUrl(removed.id);
    state.openInfoForms.delete(removed.id);
  }
  if (String(state.highlightedPostId) === id) state.highlightedPostId = null;
  savePosts(false);
  rerenderAllViews();
}

async function loadRealtimePost(postId) {
  const id = String(postId || "");
  if (!CLOUD_POSTS_ENABLED || !id || realtimePostLoads.has(id)) return;
  realtimePostLoads.add(id);
  try {
    const { data, error } = await supabaseClient.rpc("get_post_feed_item", { p_post_id: id });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.data) {
      removeRealtimePost(id);
      return;
    }
    if (!mergeRealtimePostRow(row)) scheduleCloudPostsReload(0);
  } catch (error) {
    console.warn("Annonce temps réel non récupérée, rechargement du flux :", id, error?.message || error);
    scheduleCloudPostsReload(0);
  } finally {
    realtimePostLoads.delete(id);
  }
}

// Reçoit seulement l'identifiant de l'annonce, puis récupère le contenu allégé.
function subscribeToPostChanges() {
  if (!CLOUD_POSTS_ENABLED) return;
  supabaseClient
    .channel("posts-live")
    .on("postgres_changes", { event: "*", schema: "public", table: "post_feed_events" }, (payload) => {
      const event = payload.new || payload.old;
      const postId = String(event?.post_id || "");
      if (!postId) {
        scheduleCloudPostsReload(0);
        return;
      }
      if (event.operation === "delete") {
        removeRealtimePost(postId);
        return;
      }
      if (event.operation === "insert" || event.operation === "update") {
        void loadRealtimePost(postId);
        return;
      }
      scheduleCloudPostsReload(0);
    })
    .subscribe();
}

let cloudLoadTimer = null;
