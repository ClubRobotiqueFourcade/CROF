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

    async function loadMemberDirectory() {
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
      try {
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
    const adminWrite = isAdminMembre();
    const posts = supabaseClient.from("posts");
    const { error: writeError } = adminWrite
      ? await posts.upsert({ id: postId, data: post }, { onConflict: "id" })
      : await posts.insert({ id: postId, data: post });
    if (writeError) {
      if (!adminWrite && writeError.code === "23505") {
        return { ok: false, duplicate: true, message: "Cette annonce vient d’être publiée depuis un autre compte." };
      }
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
    const pageSize = 1000;
    let offset = 0;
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
      if (latestOnly || rows.length < pageSize) break;
      offset += rows.length;
    } while (true);

    if (!feedRpcAvailable) {
      let postsQuery = supabaseClient.from("posts").select("id, data, created_at");
      if (latestOnly && cloudLastCreatedAt) {
        postsQuery = postsQuery.gt("created_at", cloudLastCreatedAt).order("created_at", { ascending: true });
      } else if (latestOnly) {
        postsQuery = postsQuery.order("created_at", { ascending: false }).limit(1000);
      } else {
        postsQuery = postsQuery.order("created_at", { ascending: true });
      }
      const { data, error } = await postsQuery;
      if (error) { console.warn("Chargement annonces serveur :", error.message); return; }
      cloudRows = data || [];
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
document.addEventListener("DOMContentLoaded", () => {
  subscribeToPostChanges();
  void cloudLoadPosts(false);
  const refreshVisiblePosts = () => {
    if (document.visibilityState === "visible") scheduleCloudPostsReload(0, true);
  };
  window.addEventListener("focus", refreshVisiblePosts);
  document.addEventListener("visibilitychange", refreshVisiblePosts);
  window.setInterval(refreshVisiblePosts, 10000);
});
// ===== Fin synchronisation Supabase =====

    function savePosts(syncToCloud = true) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(POSTS));
      } catch {
        try {
          const slim = POSTS.map((p) => {
            if (p.fichier && typeof p.fichier === "object") {
              const { dataUrl, ...restFile } = p.fichier;
              return { ...p, fichier: restFile };
            }
            return p;
          });
          const persistSlimPosts = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
          try {
            persistSlimPosts();
          } catch {
            let persisted = false;
            for (let index = slim.length - 1; index >= 0; index -= 1) {
              const cover = slim[index]?.coverImage;
              if (typeof cover !== "string" || !cover.startsWith("data:image/")) continue;
              slim[index] = { ...slim[index], coverImage: "", coverImageDeferred: true };
              try {
                persistSlimPosts();
                persisted = true;
                break;
              } catch {
                // Remove older inline covers until the remaining posts fit local storage.
              }
            }
            if (!persisted) throw new Error("Le stockage local est plein.");
          }
        } catch {
          console.warn("Les annonces n’ont pas pu être sauvegardées localement : stockage plein.");
        }
      }
      if (syncToCloud) scheduleCloudPostsSync(POSTS.map((post) => post.id));
    }

    function loadProfile() {
      try {
        const raw = localStorage.getItem(PROFILE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.name === "string" && isValidMemberName(parsed.name)) {
            return { name: parsed.name.trim() };
          }
        }
      } catch {
        // Ignore
      }
      return { name: "Membre" };
    }

    function saveProfile(name) {
      try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify({ name }));
        return true;
      } catch {
        return false;
      }
    }

    function markProfileRegistrationPending(name) {
      try {
        localStorage.setItem(PROFILE_REGISTRATION_PENDING_KEY, String(name || "").trim().toLowerCase());
        return true;
      } catch {
        return false;
      }
    }

    function clearPendingProfileRegistration(name) {
      try {
        const normalized = String(name || "").trim().toLowerCase();
        if (localStorage.getItem(PROFILE_REGISTRATION_PENDING_KEY) === normalized) {
          localStorage.removeItem(PROFILE_REGISTRATION_PENDING_KEY);
        }
      } catch {}
    }

    function readFileAsDataUrl(file, maxBytes = MAX_PERSIST_FILE_BYTES) {
      return new Promise((resolve) => {
        if (!file || file.size > maxBytes) {
          resolve("");
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => resolve("");
        reader.readAsDataURL(file);
      });
    }

    // Compresse une photo : 1600 px maximum, réencodée en WebP (ou JPEG).
    function compressImageFile(file, maxDim = 1600, quality = 0.82) {
      return new Promise((resolve) => {
        const finishFallback = () => { readFileAsDataUrl(file, MAX_COVER_FILE_BYTES).then(resolve); };
        if (!file || !file.type.startsWith("image/")) { resolve(""); return; }
        let objectUrl = "";
        try { objectUrl = URL.createObjectURL(file); } catch { finishFallback(); return; }
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(objectUrl);
          try {
            const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
            if (scale >= 1 && file.size <= 350 * 1024) { finishFallback(); return; }
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
            const ctx = canvas.getContext("2d");
            if (file.type !== "image/png") {
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            let dataUrl = canvas.toDataURL("image/webp", quality);
            if (!dataUrl.startsWith("data:image/webp")) {
              if (file.type === "image/png") { finishFallback(); return; }
              dataUrl = canvas.toDataURL("image/jpeg", quality);
            }
            resolve(dataUrl);
          } catch (error) {
            console.warn("Compression photo impossible, fichier original conservé :", error);
            finishFallback();
          }
        };
        img.onerror = () => { URL.revokeObjectURL(objectUrl); finishFallback(); };
        img.src = objectUrl;
      });
    }

    const SPELL_REPLACEMENTS = [
      [/\b(bonjou+r+|bjr)\b/gi, "bonjour"],
      [/\b(bonsou+r+|bsr)\b/gi, "bonsoir"],
      [/\b(medae|mdae|mde|mdame|mesdames?\s+et\s+monsieu+r*)\b/gi, "mesdames"],
      [/\b(monsieu+r*|msieu+r*|mnsieu+r*|mr)\b/gi, "monsieur"],
      [/\b(apero|apéro)\b/gi, "apéro"],
      [/\b(reunion|réunion)\b/gi, "réunion"],
      [/\b(probleme|problème)\b/gi, "problème"],
      [/\b(problemes|problèmes)\b/gi, "problèmes"],
      [/\b(bientot|bientôt)\b/gi, "bientôt"],
      [/\b(deja|déjà)\b/gi, "déjà"],
      [/\b(apres|après)\b/gi, "après"],
      [/\b(tres|très)\b/gi, "très"],
      [/\b(ca)\b/gi, "ça"],
      [/\b(cela)\b/gi, "cela"],
      [/\b(svp|stp)\b/gi, "s'il vous plaît"],
      [/\b(rdv)\b/gi, "rendez-vous"],
      [/\b(equipe|équipe)\b/gi, "équipe"],
      [/\b(equipes|équipes)\b/gi, "équipes"],
      [/\b(atelier|atélier)\b/gi, "atelier"],
      [/\b(ateliers|atliers)\b/gi, "ateliers"],
      [/\b(materiel|matériel)\b/gi, "matériel"],
      [/\b(batterie|baterie)\b/gi, "batterie"],
      [/\b(batteries|bateries)\b/gi, "batteries"],
      [/\b(capteur|capteurr)\b/gi, "capteur"],
      [/\b(capteurs|capteurss)\b/gi, "capteurs"],
      [/\b(chassis|châssis)\b/gi, "châssis"],
      [/\b(moteur|moteurr)\b/gi, "moteur"],
      [/\b(moteurs|moteurss)\b/gi, "moteurs"],
      [/\b(message|mesage)\b/gi, "message"],
      [/\b(messages|mesages)\b/gi, "messages"],
      [/\b(merci|mercii+)\b/gi, "merci"],
      [/\b(salut|saluu+t+)\b/gi, "salut"]
    ];

    function matchCase(source, target) {
      if (!source) return target;
      if (source === source.toUpperCase() && source.length > 1) return target.toUpperCase();
      if (source[0] === source[0].toUpperCase()) {
        return target.charAt(0).toUpperCase() + target.slice(1);
      }
      return target;
    }

    function applySpellAndPunctuation(raw, { isTitleOrSubject = false, addFinalPeriod = false } = {}) {
      const original = String(raw ?? "");
      let s = original.replace(/\r\n?/g, "\n").trim();
      if (!s) return { text: "", changed: false };

      s = s.replace(/[ \t]{2,}/g, " ");
      s = s.replace(/\s+([,.;:!?…])/g, "$1");
      s = s.replace(/([,;:])([^\s\d\n])/g, "$1 $2");
      s = s.replace(/([.!?…])([A-Za-zÀ-ÿ])/g, "$1 $2");
      s = s.replace(/([!?])\1+/g, "$1");
      s = s.replace(/\.{4,}/g, "...");
      s = s.replace(/([A-Za-zÀ-ÿ])\1{2,}/g, (_, ch) => ch + ch);

      for (const [pattern, replacement] of SPELL_REPLACEMENTS) {
        s = s.replace(pattern, (matched) => matchCase(matched, replacement));
      }

      s = s.charAt(0).toUpperCase() + s.slice(1);
      s = s.replace(/([.!?…]\s+|\n+)([a-zà-ÿ])/g, (_, sep, ch) => `${sep}${ch.toUpperCase()}`);

      if (addFinalPeriod && s.length >= 2) {
        if (!/[.!?…:;]$/.test(s)) {
          s += ".";
        }
      } else if (isTitleOrSubject) {
        s = s.replace(/\.+$/, "");
      }

      s = s.replace(/[ \t]{2,}/g, " ").trim();
      return { text: s, changed: s !== original.trim() };
    }

    function formatReadableLine(raw, options = {}) {
      if (!state.autoSpellEnabled) {
        let s = String(raw ?? "").replace(/\r\n?/g, "\n").trim();
        if (!s) return { text: "", changed: false };
        s = s.replace(/[ \t]{2,}/g, " ");
        s = s.charAt(0).toUpperCase() + s.slice(1);
        return { text: s, changed: false };
      }
      return applySpellAndPunctuation(raw, options);
    }

    function formatReadableMultiline(raw) {
      const original = String(raw ?? "");
      const cleaned = original.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      if (!cleaned) return { text: "", changed: false };

      if (!state.autoSpellEnabled) {
        const basic = cleaned
          .split("\n")
          .map((line) => {
            const t = line.trim().replace(/[ \t]{2,}/g, " ");
            return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
          })
          .join("\n");
        return { text: basic, changed: false };
      }

      let anyChanged = false;
      const lines = cleaned.split("\n").map((line, idx, arr) => {
        const trimmed = line.trim();
        if (!trimmed) return "";
        const nextLine = arr[idx + 1]?.trim() || "";
        const isEndOfBlock = !nextLine || /[.!?…:]$/.test(trimmed);
        const res = applySpellAndPunctuation(trimmed, {
          isTitleOrSubject: false,
          addFinalPeriod: isEndOfBlock
        });
        if (res.changed) anyChanged = true;
        return res.text;
      });

      const finalText = lines.join("\n").trim();
      return { text: finalText, changed: anyChanged || finalText !== original.trim() };
    }

    const initialProfile = loadProfile();
    const CUSTOM_TAG_POOL_KEY = "crof_custom_tags_v1";
    const DELETED_TAGS_KEY = "crof_deleted_tags_v1";
    const VOTER_ID_KEY = "crof_voter_id_v1";
    const voterId = (() => {
      try {
        let id = localStorage.getItem(VOTER_ID_KEY);
        if (!id) {
          id = "vote-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
          localStorage.setItem(VOTER_ID_KEY, id);
        }
        return id;
      } catch (_) { return "vote-anonyme"; }
    })();
    const likeCounts = new Map();
    const myLikes = new Set();
    const PENDING_LIKES_KEY = "crof_pending_likes_v1";
    const pendingLikes = (() => {
      try { return new Set(JSON.parse(localStorage.getItem(PENDING_LIKES_KEY) || "[]")); }
      catch (_) { return new Set(); }
    })();
    let likesRetryCount = 0;

    function persistPendingLikes() {
      try { localStorage.setItem(PENDING_LIKES_KEY, JSON.stringify([...pendingLikes])); } catch (_) {}
    }

    const state = {
      profileName: initialProfile.name,
      activeMemberPage: null,
      members: new Set(),
      membersDropdownOpen: false,
      mode: "any",
      search: "",
      tags: new Set(),
      draftTags: new Set(),
      tagDeletionMode: false,
      poolDeletionMode: false,
      tagsToDelete: new Set(),
      hiddenFilterTags: new Set(),
      customTagPool: new Set(),
      deletedTags: new Set(),
      openInfoForms: new Set(),
      highlightedPostId: null,
      editingPostId: null,
      draftCoverFile: null,
      draftAttachmentFile: null,
      draftGalleryPhotos: [],
      autoSpellEnabled: true,
      starsEnabled: true,
    };
    try {
      const savedHiddenFilterTags = JSON.parse(localStorage.getItem("crof-hidden-filter-tags-v1") || "[]");
      if (Array.isArray(savedHiddenFilterTags)) state.hiddenFilterTags = new Set(savedHiddenFilterTags.map(tag => String(tag).trim().toLocaleLowerCase("fr")));
    } catch (_) {}
    try {
      const savedCustomTags = JSON.parse(localStorage.getItem(CUSTOM_TAG_POOL_KEY) || "[]");
      if (Array.isArray(savedCustomTags)) state.customTagPool = new Set(savedCustomTags.map(tag => String(tag || "").trim().toLowerCase().replace(/^#+/, "")).filter(Boolean));
    } catch (_) {}
    try {
      const savedDeletedTags = JSON.parse(localStorage.getItem(DELETED_TAGS_KEY) || "[]");
      if (Array.isArray(savedDeletedTags)) state.deletedTags = new Set(savedDeletedTags.map(tag => String(tag || "").trim().toLowerCase().replace(/^#+/, "")).filter(Boolean));
    } catch (_) {}

    const esc = (s) => {
      const d = document.createElement("div");
      d.textContent = String(s ?? "");
      return d.innerHTML;
    };
    const normalizeTag = (t) => String(t || "").trim().toLowerCase().replace(/^#+/, "");
    const validTags = (t) => Array.isArray(t) && t.length >= 1 && t.length <= 5;
    const getMembre = (p) => p.membre ?? p.auteur ?? p.emetteur ?? "Membre";
    const canDeviceEditPost = (post) => {
      if (myPostIds.has(String(post.id))) return true;
      const membre = getMembre(post).trim().toLowerCase();
      const profile = String(state.profileName || "").trim().toLowerCase();
      return Boolean(membre && profile && membre === profile);
    };

    let startEditPostRef = null;

    function formatFileSize(bytes) {
      if (typeof bytes !== "number" || Number.isNaN(bytes) || bytes <= 0) return "";
      if (bytes < 1024) return `${bytes} o`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
      return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
    }

    function getPostFileInfo(p) {
      if (p.fichier && typeof p.fichier === "object") {
        const name = p.fichier.nom || p.fichier.name || "";
        const sizeLabel = p.fichier.tailleLabel || formatFileSize(p.fichier.taille);
        const href = sessionBlobUrls.get(String(p.id)) || p.fichier.dataUrl || p.fichier.href || "";
        return { name, sizeLabel, href };
      }
      const raw = p.fichier ?? p.zip ?? "";
      if (!raw) return { name: "", sizeLabel: "", href: "" };
      const name = String(raw);
      const href = sessionBlobUrls.get(String(p.id)) || "";
      return { name, sizeLabel: "", href };
    }

    function dataUrlToBlob(dataUrl) {
      const commaIndex = dataUrl.indexOf(",");
      if (commaIndex < 0) throw new Error("Format de fichier invalide.");
      const metadata = dataUrl.slice(5, commaIndex);
      const payload = dataUrl.slice(commaIndex + 1);
      const declaredType = (metadata.split(";")[0] || "").toLowerCase();
      const inlineTypes = new Set([
        "application/pdf",
        "image/avif",
        "image/bmp",
        "image/gif",
        "image/jpeg",
        "image/png",
        "image/webp",
        "text/plain",
        "audio/mpeg",
        "audio/ogg",
        "video/mp4",
        "video/webm"
      ]);
      const mimeType = inlineTypes.has(declaredType) ? declaredType : "application/octet-stream";
      if (metadata.endsWith(";base64")) {
        const binary = atob(payload);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return new Blob([bytes], { type: mimeType });
      }
      return new Blob([decodeURIComponent(payload)], { type: mimeType });
    }

    const BROWSER_VIEWABLE_FILE_RE = /\.(pdf|txt|md|csv|jpe?g|png|gif|webp|svg|bmp|mp4|webm|mp3|ogg|wav)$/i;

    function downloadFileInfo(info, fileUrl, postId = "") {
      const extension = (String(info.name || "").match(/\.([a-z0-9]+)$/i) || [])[1] || "";
      const downloadLink = document.createElement("a");
      downloadLink.href = fileUrl;
      downloadLink.download = info.name;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      lastFileStatusMessage = `Le fichier « ${info.name} »${extension ? ` (${extension.toUpperCase()})` : ""} se télécharge automatiquement : votre navigateur ne peut pas l’afficher directement.`;
      state.highlightedPostId = postId || state.highlightedPostId;
      renderFeed();
    }

    function openFileInfo(info, postId = "") {
      if (!info || !info.name) return;
      if (!info.href) {
        lastFileStatusMessage = `Fichier « ${info.name} » : contenu non conservé (re-sélectionnez le fichier si besoin).`;
        state.highlightedPostId = postId || state.highlightedPostId;
        renderFeed();
        return;
      }
      lastFileStatusMessage = "";
      let fileUrl = info.href;
      if (info.href.startsWith("data:")) {
        try {
          fileUrl = URL.createObjectURL(dataUrlToBlob(info.href));
        } catch (error) {
          console.error("Ouverture du fichier impossible :", error);
          lastFileStatusMessage = `Impossible d’ouvrir le fichier « ${info.name} ».`;
          state.highlightedPostId = postId || state.highlightedPostId;
          renderFeed();
          return;
        }
      }
      if (BROWSER_VIEWABLE_FILE_RE.test(String(info.name || ""))) {
        window.location.assign(fileUrl);
        return;
      }
      downloadFileInfo(info, fileUrl, postId);
    }

    const attachmentUrlCache = new Map();
    const ATTACHMENT_URL_CACHE_LIMIT = 12;

    let attachmentPrefetchInFlight = false;
    async function prefetchPostAttachments() {
      if (!CLOUD_POSTS_ENABLED || attachmentPrefetchInFlight) return;
      attachmentPrefetchInFlight = true;
      try {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        for (const post of POSTS) {
          const postId = String(post.id || "");
          if (!postId || attachmentUrlCache.has(postId)) continue;
          const info = getPostFileInfo(post);
          if (!info.name || info.href) continue;
          try {
            const { data, error } = await supabaseClient.rpc("get_post_attachment", { p_post_id: postId });
            if (error) continue;
            const attachment = typeof data === "string" ? JSON.parse(data) : data;
            const href = attachment?.dataUrl || attachment?.href || attachment?.url || "";
            if (href && href.startsWith("data:")) {
              cacheAttachmentUrl(postId, URL.createObjectURL(dataUrlToBlob(href)));
            }
          } catch (prefetchError) {
            console.warn("Préchargement du fichier joint impossible :", prefetchError);
          }
        }
      } finally {
        attachmentPrefetchInFlight = false;
      }
    }

    function cacheAttachmentUrl(postId, url) {
      if (attachmentUrlCache.has(postId)) attachmentUrlCache.delete(postId);
      attachmentUrlCache.set(postId, url);
      while (attachmentUrlCache.size > ATTACHMENT_URL_CACHE_LIMIT) {
        const oldestKey = attachmentUrlCache.keys().next().value;
        const oldestUrl = attachmentUrlCache.get(oldestKey);
        if (oldestUrl && oldestUrl.startsWith("blob:")) URL.revokeObjectURL(oldestUrl);
        attachmentUrlCache.delete(oldestKey);
      }
    }

    async function openPostAttachment(post) {
      if (!post) return;
      const postId = String(post.id || "");
      const info = getPostFileInfo(post);

      if (info.href) {
        openFileInfo(info, postId);
        return;
      }
      const cachedUrl = attachmentUrlCache.get(postId);
      if (cachedUrl) {
        openFileInfo({ ...info, href: cachedUrl }, postId);
        return;
      }
      if (!CLOUD_POSTS_ENABLED || !postId) {
        lastFileStatusMessage = `Le fichier « ${info.name} » n’est pas disponible.`;
        state.highlightedPostId = postId;
        renderFeed();
        return;
      }
      lastFileStatusMessage = `Ouverture du fichier « ${info.name} »…`;
      state.highlightedPostId = postId;
      renderFeed();
      try {
        const { data, error } = await supabaseClient.rpc("get_post_attachment", { p_post_id: postId });
        if (error) throw error;
        const attachment = typeof data === "string" ? JSON.parse(data) : data;
        const href = attachment?.dataUrl || attachment?.href || attachment?.url || "";
        if (!href) throw new Error("Le contenu du fichier est introuvable.");
        let fileUrl = href;
        if (href.startsWith("data:")) {
          fileUrl = URL.createObjectURL(dataUrlToBlob(href));
          cacheAttachmentUrl(postId, fileUrl);
        }
        lastFileStatusMessage = "";
        openFileInfo({ ...info, href: fileUrl }, postId);
      } catch (error) {
        lastFileStatusMessage = `Impossible d’ouvrir « ${info.name} » : ${error?.message || "fichier indisponible"}`;
        state.highlightedPostId = postId;
        renderFeed();
      }
    }

    function renderFileSlotHTML(p, isDraftPreview = false) {
      const info = getPostFileInfo(p, isDraftPreview);

      if (!info.name) {
        return `<span>Aucun fichier joint</span>`;
      }

      const sizePart = info.sizeLabel ? `<span class="file-size-hint">(${esc(info.sizeLabel)})</span>` : "";
      const postIdAttr = isDraftPreview ? "preview" : String(p.id || "");
      const openBtn = `<button type="button" class="file-open-btn" data-open-post="${esc(postIdAttr)}" data-draft="${isDraftPreview ? "1" : "0"}">Ouvrir</button>`;
      const linkPart = info.href
        ? `<a class="file-link" href="#" data-open-post="${esc(postIdAttr)}" data-draft="${isDraftPreview ? "1" : "0"}">📎 ${esc(info.name)}</a>`
        : `<span>📎 ${esc(info.name)}</span>`;
      const statusNote = !isDraftPreview && lastFileStatusMessage && String(state.highlightedPostId) === String(p.id)
        ? `<span class="file-status-note">${esc(lastFileStatusMessage)}</span>`
        : "";

      return `<span class="file-actions">${openBtn} ${linkPart}${sizePart}${statusNote}</span>`;
    }

    function resolveBlogTarget(post) {
      if (!post) return { siteUrl: "", fileInfo: null };
      const fileInfo = getPostFileInfo(post, false);
      let siteUrl = "";

      if (Array.isArray(post.infos)) {
        for (const inf of post.infos) {
          const candidate = normalizeExternalSite(inf?.site);
          if (candidate) {
            siteUrl = candidate;
            break;
          }
        }
      }
      if (!siteUrl && post.site) {
        siteUrl = normalizeExternalSite(post.site);
      }

      return { siteUrl, fileInfo };
    }

    function openBlogSiteOrPage(blogId, options = {}) {
      const { launchExternal = true } = options;
      const post = POSTS.find((p) => String(p.id) === String(blogId));
      if (!post) return;

      const { siteUrl, fileInfo } = resolveBlogTarget(post);
      if (launchExternal && fileInfo && fileInfo.name) {
        void openPostAttachment(post);
        return;
      }

      if (launchExternal) {
        if (siteUrl) {
          window.open(siteUrl, "_blank", "noopener,noreferrer");
        } else if (fileInfo && fileInfo.name && fileInfo.href) {
          openFileInfo(fileInfo, post.id);
        }
      }

      state.highlightedPostId = post.id;
      const target = document.querySelector(`article.post[data-id="${CSS.escape(String(post.id))}"]`);
      if (target) {
        document.querySelectorAll("article.post.just-published").forEach((el) => el.classList.remove("just-published"));
        target.classList.add("just-published");
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }

    function renderMemberPage() {
      const panel = document.getElementById("member-page-panel");
      const titleEl = document.getElementById("member-page-title");
      const subEl = document.getElementById("member-page-sub");
      const siteLinkEl = document.getElementById("member-page-site-link");
      const contentEl = document.getElementById("member-page-content");
      if (!panel || !titleEl || !subEl || !siteLinkEl || !contentEl) return;

      const memberName = state.activeMemberPage;
      if (!memberName) {
        panel.classList.remove("open");
        return;
      }

      panel.classList.add("open");
      titleEl.textContent = `Page de ${memberName}`;

      const memberInfos = [];
      let foundSite = "";
      for (const p of POSTS) {
        if (Array.isArray(p.infos)) {
          for (const inf of p.infos) {
            const owner = inf.membre || inf.auteur || getMembre(p);
            if (owner.toLowerCase() === memberName.toLowerCase()) {
              const normalizedSite = normalizeExternalSite(inf.site);
              if (normalizedSite && !foundSite) foundSite = normalizedSite;
              memberInfos.push({
                postTitle: p.titre || p.sujet || `Annonce #${p.id}`,
                detail: inf.detail || "",
                pageNote: inf.pageNote || "",
                site: normalizedSite,
                date: inf.date || p.date
              });
            }
          }
        }
      }

      const memberPosts = POSTS.filter((p) => getMembre(p).toLowerCase() === memberName.toLowerCase());
      subEl.textContent = `${memberInfos.length} information(s) créée(s) • ${memberPosts.length} annonce(s)`;

      if (foundSite) {
        siteLinkEl.href = foundSite;
        siteLinkEl.textContent = `🌐 Son site : ${foundSite.replace(/^https?:\/\//i, "")}`;
        siteLinkEl.hidden = false;
      } else {
        siteLinkEl.hidden = true;
      }

      const cards = [];
      for (const inf of memberInfos) {
        cards.push(`
          <details class="member-mini-card member-mini-info">
            <summary>
              <span class="member-mini-kind">Information · ${esc(formatDateFR(inf.date))}</span>
              <strong>Sur : ${esc(inf.postTitle)}</strong>
            </summary>
            <div class="member-mini-details">
              ${inf.detail ? `<p>${esc(inf.detail)}</p>` : ""}
              ${inf.pageNote ? `<p><strong>Page personnelle</strong><br>${esc(inf.pageNote)}</p>` : ""}
              ${inf.site ? `<a class="site-link-chip" href="${esc(inf.site)}" target="_blank" rel="noopener noreferrer">Visiter le site</a>` : ""}
            </div>
          </details>
        `);
      }
      for (const p of memberPosts) {
        const postId = String(p.id || "");
        const postTitle = p.titre || p.sujet || `Annonce #${postId}`;
        cards.push(`
          <article class="member-mini-card">
            <div class="member-mini-card-top">
              <span class="member-mini-kind">Annonce</span>
              <time>${esc(formatDateFR(p.date))}</time>
            </div>
            <strong>${esc(postTitle)}</strong>
            ${p.texte ? `<p>${esc(p.texte)}</p>` : ""}
            <button type="button" class="btn btn-sm member-mini-open" data-open-member-post="${esc(postId)}">Ouvrir l’annonce →</button>
          </article>
        `);
      }

      if (!cards.length) {
        cards.push(`
          <div class="member-mini-card">
            <strong>Espace personnel de ${esc(memberName)}</strong>
            <p>Publiez une annonce ou ajoutez une information pour enrichir cette page ou lier un site web.</p>
          </div>
        `);
      }

      contentEl.innerHTML = cards.join("");
      contentEl.querySelectorAll("[data-open-member-post]").forEach((button) => {
        button.addEventListener("click", () => openBlogSiteOrPage(button.dataset.openMemberPost));
      });
    }

    function openMemberPageFromInfo(memberName, rawSiteUrl) {
      const cleanName = String(memberName || "").trim() || "Membre";
      const normalizedSite = normalizeExternalSite(rawSiteUrl);
      state.activeMemberPage = cleanName;
      renderMemberPage();

      const panel = document.getElementById("member-page-panel");
      if (panel) {
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      if (normalizedSite) {
        window.open(normalizedSite, "_blank", "noopener,noreferrer");
      }
    }

    function renderProfileDeleteSelect() {
      const deleteBox = document.getElementById("profile-post-delete-box");
      if (deleteBox) deleteBox.hidden = !isAdminMembre();
      if (!isAdminMembre()) return;

      const select = document.getElementById("profile-delete-select");
      const deleteButton = document.getElementById("btn-profile-delete-post");
      const deleteAllButton = document.getElementById("btn-profile-delete-all");
      const memberSelect = document.getElementById("profile-member-delete-select");
      const deleteMemberButton = document.getElementById("btn-profile-delete-member");
      if (!select || !deleteButton || !deleteAllButton || !memberSelect || !deleteMemberButton) return;

      const previousValue = select.value;
      const previousMember = memberSelect.value;
      const memberNames = [...new Set(registeredMembers.map((name) => String(name || "").trim()).filter(Boolean))];
      memberSelect.innerHTML = memberNames.length
        ? memberNames.map((name) => `<option value="${esc(name.toLowerCase())}">${esc(name)}</option>`).join("")
        : `<option value="">Aucun membre</option>`;
      memberSelect.disabled = !memberNames.length;
      if (previousMember && memberNames.some((name) => name.toLowerCase() === previousMember)) {
        memberSelect.value = previousMember;
      }
      deleteMemberButton.disabled = !memberNames.length || deletingMemberNames.has(memberSelect.value);

      if (!POSTS.length) {
        select.innerHTML = `<option value="">Aucune annonce</option>`;
        select.disabled = true;
        deleteButton.disabled = true;
        deleteAllButton.disabled = true;
        return;
      }

      select.disabled = false;
      deleteButton.disabled = false;
      deleteAllButton.disabled = false;
      select.innerHTML = POSTS.map((post) => {
        const title = post.titre || post.sujet || `Annonce #${post.id}`;
        return `<option value="${esc(post.id)}">${esc(getMembre(post))} — ${esc(title)}</option>`;
      }).join("");
      if (previousValue && POSTS.some((post) => String(post.id) === previousValue)) {
        select.value = previousValue;
      }
    }

    function renderAdminAuthUi(message = "", kind = "") {
      const loginForm = document.getElementById("admin-login-form");
      const sessionPanel = document.getElementById("admin-session-panel");
      const sessionLabel = document.getElementById("admin-session-label");
      const status = document.getElementById("admin-auth-status");
      const adminContent = document.getElementById("admin-auth-content");
      const adminDisclose = document.getElementById("btn-admin-disclose");
      if (loginForm) loginForm.hidden = Boolean(authenticatedAdmin);
      if (sessionPanel) sessionPanel.hidden = !authenticatedAdmin;
      if (adminContent) adminContent.hidden = !authenticatedAdmin;
      if (adminDisclose) adminDisclose.setAttribute("aria-expanded", String(Boolean(authenticatedAdmin)));
      if (sessionLabel && authenticatedAdmin) sessionLabel.textContent = "Session active";
      if (status) {
        status.className = `profile-delete-status${kind ? ` ${kind}` : ""}`;
        status.textContent = message;
      }
      renderProfileDeleteSelect();
      renderAdminManageUi();
      if (typeof renderFeed === "function") renderFeed();
    }

    async function loadAdminUsernames() {
      if (!CLOUD_POSTS_ENABLED) return;
      try {
        const { data: adminRows, error } = await supabaseClient
          .from("site_admins")
          .select("auth_user_id");
        if (error) throw error;
        const ids = (adminRows || []).map((row) => row.auth_user_id).filter(Boolean);
        const usernames = new Set();
        if (ids.length) {
          const { data: profileRows, error: profileError } = await supabaseClient
            .from("profiles")
            .select("id, username")
            .in("id", ids);
          if (profileError) throw profileError;
          for (const profile of profileRows || []) {
            const username = String(profile.username || "").trim().toLowerCase();
            if (username) usernames.add(username);
          }
        }
        adminUsernames.clear();
        for (const username of usernames) adminUsernames.add(username);
        renderAdminManageUi();
      } catch (error) {
        console.error("Chargement des admins impossible :", error);
        renderAdminManageUi("Chargement des admins impossible : " + (error.message || "erreur Supabase") + ".", "err");
      }
    }

    function renderAdminManageUi(message = "", kind = "") {
      const box = document.getElementById("admin-manage-box");
      if (!box) return;
      box.hidden = !isAdminMembre();
      if (box.hidden) return;

      const select = document.getElementById("admin-member-select");
      const promoteButton = document.getElementById("btn-admin-promote");
      const demoteButton = document.getElementById("btn-admin-demote");
      const status = document.getElementById("admin-manage-status");
      if (!select || !promoteButton || !demoteButton) return;

      const memberNames = [...new Set(registeredMembers.map((name) => String(name || "").trim()).filter(Boolean))];
      const previousValue = select.value;
      select.innerHTML = memberNames.length
        ? memberNames.map((name) => {
            const isAdmin = adminUsernames.has(name.toLowerCase());
            return `<option value="${esc(name.toLowerCase())}">${esc(name)}${isAdmin ? " \uD83D\uDC51" : ""}</option>`;
          }).join("")
        : `<option value="">Aucun membre</option>`;
      if (previousValue && memberNames.some((name) => name.toLowerCase() === previousValue)) {
        select.value = previousValue;
      }
      const busy = adminManageInFlight || !memberNames.length;
      promoteButton.disabled = busy;
      demoteButton.disabled = busy || !adminUsernames.has(select.value);

      if (status && (message || kind)) {
        status.className = `profile-delete-status${kind ? ` ${kind}` : ""}`;
        status.textContent = message;
      }
    }

    async function cloudSetAdmin(usernameNormalized, makeAdmin) {
      if (!isAdminMembre()) {
        return { ok: false, message: "Action réservée à l’administrateur connecté." };
      }
      if (!CLOUD_POSTS_ENABLED) {
        return { ok: false, message: "Supabase est indisponible." };
      }
      try {
        const { data: resolvedName, error } = await supabaseClient.rpc("admin_set_admin", {
          p_username: usernameNormalized,
          p_make_admin: makeAdmin
        });
        if (!error) {
          return { ok: true, username: String(resolvedName || usernameNormalized), message: "" };
        }
        const missingFunction = error.code === "PGRST202" ||
          /could not find the function public\.admin_set_admin/i.test(error.message || "");
        if (!missingFunction) {
          console.error("Gestion des admins impossible :", error);
          return { ok: false, message: error.message || "Erreur Supabase." };
        }
        console.warn("Fonction admin_set_admin absente : bascule vers la mise à jour directe (exécutez supabase/manage-admins.sql dans Supabase).");
      } catch (error) {
        console.error("Gestion des admins impossible :", error);
        return { ok: false, message: error?.message || "Erreur réseau." };
      }
      try {
        const { data: profileRows, error: profileError } = await supabaseClient
          .from("profiles")
          .select("id, username")
          .ilike("username", usernameNormalized)
          .limit(1);
        if (profileError) throw profileError;
        const profile = (profileRows || [])[0];
        if (!profile) {
          return { ok: false, message: "Membre introuvable côté serveur : exécutez le script supabase/manage-admins.sql dans Supabase." };
        }
        if (makeAdmin) {
          const { error } = await supabaseClient
            .from("site_admins")
            .insert({ auth_user_id: profile.id });
          if (error) {
            if (error.code === "23505") return { ok: true, username: usernameNormalized, message: "" };
            throw error;
          }
        } else {
          const { error } = await supabaseClient
            .from("site_admins")
            .delete()
            .eq("auth_user_id", profile.id);
          if (error) throw error;
        }
        return { ok: true, username: String(profile.username || usernameNormalized), message: "" };
      } catch (error) {
        console.error("Gestion des admins impossible :", error);
        return { ok: false, message: error?.message || "Erreur réseau." };
      }
    }

    async function handleSetAdmin(makeAdmin) {
      const select = document.getElementById("admin-member-select");
      const status = document.getElementById("admin-manage-status");
      if (!select || !select.value || adminManageInFlight) return;
      const usernameNormalized = select.value;
      const displayName = registeredMembers.find((name) => name.toLowerCase() === usernameNormalized) || usernameNormalized;
      if (!window.confirm(`${makeAdmin ? "Donner" : "Retirer"} les droits admin à ${displayName} ?`)) return;
      adminManageInFlight = true;
      renderAdminManageUi();
      if (status) {
        status.className = "profile-delete-status";
        status.textContent = makeAdmin ? "Attribution des droits admin…" : "Retrait des droits admin…";
      }
      const result = await cloudSetAdmin(usernameNormalized, makeAdmin);
      adminManageInFlight = false;
      if (result.ok) {
        const resolvedName = result.username || displayName;
        if (makeAdmin) adminUsernames.add(usernameNormalized);
        else adminUsernames.delete(usernameNormalized);
        renderAdminManageUi(makeAdmin
          ? `${resolvedName} est maintenant admin.`
          : `${resolvedName} n’est plus admin.`);
      } else {
        renderAdminManageUi(result.message || "Action impossible.", "err");
      }
    }

    async function refreshAdminAuthState() {
      const requestVersion = ++adminAuthCheckVersion;
      const isCurrentRequest = () => requestVersion === adminAuthCheckVersion;
      try {
        if (!CLOUD_POSTS_ENABLED) {
          if (!isCurrentRequest()) return false;
          authenticatedAdmin = null;
          renderAdminAuthUi("Supabase est indisponible.", "err");
          return false;
        }

        const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
        if (!isCurrentRequest()) return false;
        if (sessionError) throw sessionError;
        const session = sessionData.session;
        if (!session) {
          authenticatedAdmin = null;
          renderAdminAuthUi();
          return false;
        }

        const { data: adminRecord, error: adminError } = await supabaseClient
          .from("site_admins")
          .select("auth_user_id")
          .eq("auth_user_id", session.user.id)
          .maybeSingle();
        if (!isCurrentRequest()) return false;
        if (adminError) throw adminError;
        if (!adminRecord) {
          const { error: signOutError } = await supabaseClient.auth.signOut();
          if (!isCurrentRequest()) return false;
          if (signOutError) console.error("Déconnexion du compte non-admin impossible :", signOutError);
          authenticatedAdmin = null;
          renderAdminAuthUi("Compte connecté sans droits administrateur.", "err");
          return false;
        }

        authenticatedAdmin = { auth_user_id: adminRecord.auth_user_id };
        renderAdminAuthUi();
        void loadAdminUsernames();
        return true;
      } catch (error) {
        if (!isCurrentRequest()) return false;
        authenticatedAdmin = null;
        console.error("Vérification des droits admin impossible :", error);
        renderAdminAuthUi("Vérification admin impossible : " + (error.message || "erreur Supabase") + ".", "err");
        return false;
      }
    }

    async function deletePostById(postId) {
      if (!isAdminMembre()) return;
      const id = String(postId);
      if (deletingPostIds.has(id)) return;
      const postIndex = POSTS.findIndex((post) => String(post.id) === id);
      const status = document.getElementById("profile-delete-status");
      if (postIndex < 0) {
        if (status) {
          status.className = "profile-delete-status err";
          status.textContent = "Annonce introuvable.";
        }
        return;
      }

      const selectedPost = POSTS[postIndex];
      const deleteButton = document.getElementById("btn-profile-delete-post");
      const wasInfoFormOpen = state.openInfoForms.has(selectedPost.id);
      const previousHighlightedPostId = state.highlightedPostId;
      const restorePost = () => {
        POSTS.splice(Math.min(postIndex, POSTS.length), 0, selectedPost);
        deletedPostIds.delete(id);
        try { localStorage.setItem(DELETED_IDS_KEY, JSON.stringify([...deletedPostIds])); }
        catch (error) { console.warn("Marque de suppression non sauvegardée :", error); }
        if (wasInfoFormOpen) state.openInfoForms.add(selectedPost.id);
        state.highlightedPostId = previousHighlightedPostId;
        savePosts(false);
        rerenderAllViews();
      };

      deletingPostIds.add(id);
      if (deleteButton) deleteButton.disabled = true;
      POSTS.splice(postIndex, 1);
      markPostDeleted(id);
      state.openInfoForms.delete(selectedPost.id);
      if (String(state.highlightedPostId) === id) state.highlightedPostId = null;
      savePosts(false);
      rerenderAllViews();
      if (status) {
        status.className = "profile-delete-status";
        status.textContent = "Suppression en cours…";
      }

      try {
        const result = await cloudDeletePostById(id);
        if (!result.ok) {
          restorePost();
          if (status) {
            status.className = "profile-delete-status err";
            status.textContent = `Suppression impossible : ${result.message}`;
          }
          return;
        }

        revokeBlobUrl(selectedPost.id);
        if (status) {
          const title = selectedPost.titre || selectedPost.sujet || `#${selectedPost.id}`;
          status.className = "profile-delete-status ok";
          status.textContent = `Supprimé : ${title} (${getMembre(selectedPost)})`;
        }
      } catch (error) {
        console.error("Suppression du blog impossible :", error);
        restorePost();
        if (status) {
          status.className = "profile-delete-status err";
          status.textContent = `Suppression impossible : ${error?.message || "Erreur inattendue."}`;
        }
      } finally {
        deletingPostIds.delete(id);
        if (deleteButton) deleteButton.disabled = false;
      }
    }

    async function deleteAllPostsDefinitively() {
      if (!isAdminMembre() || !window.confirm("Supprimer définitivement toutes les annonces ?")) return;
      const status = document.getElementById("profile-delete-status");
      if (status) {
        status.className = "profile-delete-status";
        status.textContent = "Suppression en cours…";
      }
      const result = await cloudDeleteAllPosts();
      if (!result.ok) {
        if (status) {
          status.className = "profile-delete-status err";
          status.textContent = `Suppression impossible : ${result.message}`;
        }
        return;
      }

      for (const post of POSTS) markPostDeleted(post.id);
      POSTS.splice(0, POSTS.length);
      revokeAllBlobUrls();
      state.openInfoForms.clear();
      state.highlightedPostId = null;
      state.members.clear();
      state.tags.clear();
      savePosts(false);
      renderProfileDeleteSelect();
      renderMembersDropdown();
      renderSidebarLists();
      renderTagsBar();
      renderFeed();
      if (state.activeMemberPage) renderMemberPage();
      if (status) {
        status.className = "profile-delete-status ok";
        status.textContent = "Toutes les annonces ont été supprimées.";
      }
    }

    async function deleteMemberByUsername(usernameNormalized) {
      if (!isAdminMembre()) return;
      const normalizedUsername = String(usernameNormalized || "").trim().toLowerCase();
      if (!normalizedUsername || deletingMemberNames.has(normalizedUsername)) return;
      const memberName = registeredMembers.find((name) => name.toLowerCase() === normalizedUsername) || normalizedUsername;
      if (String(state.profileName || "").trim().toLowerCase() === normalizedUsername) {
        const status = document.getElementById("profile-delete-status");
        if (status) {
          status.className = "profile-delete-status err";
          status.textContent = "Impossible de supprimer le pseudo utilisé sur cet appareil.";
        }
        return;
      }
      if (!window.confirm("Supprimer le membre « " + memberName + " » et toutes ses annonces ?")) return;

      deletingMemberNames.add(normalizedUsername);
      const deleteMemberButton = document.getElementById("btn-profile-delete-member");
      if (deleteMemberButton) deleteMemberButton.disabled = true;
      try {
        const status = document.getElementById("profile-delete-status");
        if (status) {
          status.className = "profile-delete-status";
          status.textContent = "Suppression du membre et de ses annonces…";
        }
        const result = await cloudDeleteMember(normalizedUsername);
        if (!result.ok || !result.deleted) {
          if (status) {
            status.className = "profile-delete-status err";
            status.textContent = result.ok ? "Membre introuvable." : "Suppression impossible : " + result.message;
          }
          return;
        }

        memberDirectoryLoadVersion += 1;
        const updatedPostIds = [];
        for (let index = POSTS.length - 1; index >= 0; index--) {
          if (getMembre(POSTS[index]).trim().toLowerCase() !== normalizedUsername) continue;
          const [removed] = POSTS.splice(index, 1);
          markPostDeleted(removed.id);
          revokeBlobUrl(removed.id);
          state.openInfoForms.delete(removed.id);
          if (String(state.highlightedPostId) === String(removed.id)) state.highlightedPostId = null;
        }

        for (const post of POSTS) {
          if (!Array.isArray(post.infos)) continue;
          const remainingInfos = post.infos.filter((info) => {
            const owner = String(info?.membre ?? info?.auteur ?? "").trim().toLowerCase();
            return owner !== normalizedUsername;
          });
          if (remainingInfos.length !== post.infos.length) {
            post.infos = remainingInfos;
            updatedPostIds.push(post.id);
          }
        }

        deletedMembers.add(normalizedUsername);
        registeredMembers = registeredMembers.filter((name) => name.toLowerCase() !== normalizedUsername);
        state.members = new Set([...state.members].filter((name) => name.trim().toLowerCase() !== normalizedUsername));
        if (state.activeMemberPage?.trim().toLowerCase() === normalizedUsername) state.activeMemberPage = null;
        savePosts(false);
        scheduleCloudPostsSync(updatedPostIds);
        renderProfileDeleteSelect();
        renderMembersDropdown();
        renderSidebarLists();
        renderTagsBar();
        renderFeed();
        renderMemberPage();
        if (status) {
          status.className = "profile-delete-status ok";
          status.textContent = "Profil « " + memberName + " », annonces et contributions supprimés. Le pseudo peut être repris.";
        }
      } catch (error) {
        console.error("Suppression du membre impossible :", error);
        const status = document.getElementById("profile-delete-status");
        if (status) {
          status.className = "profile-delete-status err";
          status.textContent = "Suppression impossible : " + (error?.message || "erreur inattendue.");
        }
      } finally {
        deletingMemberNames.delete(normalizedUsername);
        renderProfileDeleteSelect();
      }
    }

    function syncProfileUI() {
      const name = state.profileName || "Membre";
      const nameDisplay = document.getElementById("profile-name-display");
      if (nameDisplay) nameDisplay.textContent = name;

      const inputEl = document.getElementById("profile-name-input");
      if (inputEl && document.activeElement !== inputEl) {
        inputEl.value = name;
      }

      const membreField = document.getElementById("a-membre");
      if (membreField && document.activeElement !== membreField && !membreField.value.trim()) {
        membreField.value = name;
      }

      const myPostsCount = POSTS.filter((p) => getMembre(p).toLowerCase() === name.toLowerCase()).length;
      const totalInfosCount = POSTS.reduce((acc, p) => acc + (Array.isArray(p.infos) ? p.infos.length : 0), 0);
      const statsEl = document.getElementById("profile-summary-stats");
      if (statsEl) {
        statsEl.textContent = `${myPostsCount} annonce(s) • ${totalInfosCount} info(s)`;
      }

      renderProfileDeleteSelect();

      document.querySelectorAll(".info-membre").forEach((inp) => {
        if (document.activeElement !== inp && inp.dataset.synced !== "1") {
          inp.value = name;
        }
      });
    }

    function setMembersDropdownOpen(open) {
      state.membersDropdownOpen = Boolean(open);
      const wrap = document.getElementById("dd-members");
      const btn = document.getElementById("btn-dd-members");
      const parentPanel = wrap ? wrap.closest(".panel") : null;
      if (wrap) wrap.classList.toggle("open", state.membersDropdownOpen);
      if (parentPanel) parentPanel.classList.toggle("has-open-dd", state.membersDropdownOpen);
      if (btn) btn.setAttribute("aria-expanded", String(state.membersDropdownOpen));
    }

    function setCreateAnnonceOpen(open) {
      const panel = document.getElementById("create-actu-panel");
      const btn = document.getElementById("btn-create-actu");
      const isOpen = Boolean(open);
      panel.classList.toggle("open", isOpen);
      if (btn) btn.setAttribute("aria-expanded", String(isOpen));
      if (!isOpen && state.poolDeletionMode) setPoolDeletionMode(false);
      if (isOpen) {
        setMembersDropdownOpen(false);
        syncProfileUI();
        renderDraftTagPicker();
        renderActuPreview();
        document.getElementById("a-membre").focus();
      }
    }

    function setSettingsOpen(open) {
      const panel = document.getElementById("settings-panel");
      const btn = document.getElementById("btn-settings");
      const isOpen = Boolean(open);
      panel.classList.toggle("open", isOpen);
      if (btn) btn.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) {
        setMembersDropdownOpen(false);
      }
    }

    // Crée une illustration SVG originale, indépendante de la photo ou du fichier joint.
    const optimizedCoverPostIds = new Set([
      "actu-eeac0dacc8ad82e2651853df916023d8d32410914bac614a4514ebb6b5d7629f",
      "actu-0e84ad477ff92a9fbc61116293f6020a93ba37a701ba5d7a9b52db8ebcffdd38",
      "actu-bac3da6d3b16d1db922b8ed620f83d966694ab994d8b161c07d37bb97a4bb510",
      "actu-af273b836932581653ad873f99130e8b2b014e573c896381c6ebff942124b7ac",
      "actu-7e3703d1e44dd001e27fcc3384de46a7984f97d3d274e4af666f4761f0169bb"
    ]);
    function getOptimizedArticleCover(postId) {
      if (!optimizedCoverPostIds.has(String(postId))) return "";
      const prefix = location.protocol === "file:" && !location.pathname.toLowerCase().includes("/blog/") ? "blog/assets/covers/" : "assets/covers/";
      return new URL(`${prefix}${encodeURIComponent(postId)}.webp`, document.baseURI).href;
    }

    function buildArticleThumbnail(post) {
      const source = [post?.titre, post?.sujet, post?.texte, ...(Array.isArray(post?.tags) ? post.tags : [])]
        .filter(Boolean).join(" ").toLowerCase();
      const themes = [
        { keys: ["electron", "circuit", "capteur", "carte", "alim"], label: "ÉLECTRONIQUE", a: "#06b6d4", b: "#2563eb", icon: "circuit" },
        { keys: ["cao", "3d", "piece", "chassis", "impression"], label: "CONCEPTION 3D", a: "#ff8fbf", b: "#c2187e", icon: "cube" },
        { keys: ["competition", "cdfr", "coupe", "match", "defi"], label: "COMPÉTITION", a: "#f97316", b: "#db2777", icon: "star" },
        { keys: ["code", "programm", "logiciel", "python", "arduino"], label: "PROGRAMMATION", a: "#22c55e", b: "#0f766e", icon: "code" }
      ];
      const theme = themes.find((item) => item.keys.some((key) => source.includes(key))) ||
        { label: "ROBOTIQUE", a: "#ff2e88", b: "#2563eb", icon: "robot" };
      let hash = 0;
      for (let i = 0; i < source.length; i++) hash = (hash * 31 + source.charCodeAt(i)) >>> 0;
      const shift = hash % 36;
      const dots = Array.from({ length: 12 }, (_, i) => {
        const x = 18 + ((i * 37 + shift) % 284);
        const y = 16 + ((i * 23 + shift * 3) % 148);
        return `<circle cx="${x}" cy="${y}" r="${i % 3 === 0 ? 2.4 : 1.4}" fill="white" opacity=".42"/>`;
      }).join("");
      const icon = theme.icon === "circuit"
        ? '<path d="M112 76h22l12-12h22m-56 34h35l13 13h24m-72-1h-17l-12 12H70" fill="none" stroke="white" stroke-width="5" stroke-linecap="round"/><circle cx="170" cy="64" r="5" fill="white"/><circle cx="184" cy="111" r="5" fill="white"/>'
        : theme.icon === "cube"
        ? '<path d="m150 49 42 23v48l-42 24-42-24V72z M108 72l42 24 42-24M150 96v48" fill="none" stroke="white" stroke-width="5" stroke-linejoin="round"/>'
        : theme.icon === "star"
        ? '<path d="m150 42 14 29 32 5-23 22 6 32-29-15-29 15 6-32-23-22 32-5z" fill="none" stroke="white" stroke-width="5" stroke-linejoin="round"/>'
        : theme.icon === "code"
        ? '<path d="m130 62-27 28 27 28m40-56 27 28-27 28m-8-69-24 82" fill="none" stroke="white" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'
        : '<rect x="113" y="58" width="74" height="62" rx="18" fill="none" stroke="white" stroke-width="5"/><path d="M150 43v15m-18 25h1m34 0h1m-28 18h20m-47-21h-9m92 0h9" stroke="white" stroke-width="5" stroke-linecap="round"/>';
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${theme.a}"/><stop offset="1" stop-color="${theme.b}"/></linearGradient><radialGradient id="glow"><stop stop-color="white" stop-opacity=".28"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient></defs>
        <rect width="320" height="180" rx="18" fill="url(#g)"/><circle cx="255" cy="35" r="105" fill="url(#glow)"/>
        <path d="M0 145 95 75l56 42 72-58 97 71v50H0z" fill="#08051b" opacity=".18"/>
        ${dots}${icon}<text x="18" y="161" fill="white" font-family="Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="2">${theme.label}</text>
        <path d="M18 170h284" stroke="white" stroke-opacity=".45" stroke-width="2"/>
      </svg>`;
      return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
    }

    function buildPostCardHTML(p, options = {}) {
      const { interactive = true, isDraftPreview = false, today = getLocalToday() } = options;
      const membre = getMembre(p);
      const canEditPosts = interactive && isAdminMembre();
      const canEditThisPost = isAdminMembre() || canDeviceEditPost(p);
      const tags = Array.isArray(p.tags) ? p.tags : [];
      const infos = Array.isArray(p.infos) ? p.infos : [];
      const eventDate = typeof p.eventDate === "string" ? p.eventDate.trim() : "";
      const eventHTML = eventDate
        ? `<div class="event-banner" aria-label="Événement le ${esc(formatDateFR(eventDate))}">
            <span class="event-badge">Événement</span>
            <span class="event-date">📅 ${esc(formatDateFR(eventDate))}</span>
            <span class="event-countdown">${esc(eventCountdown(eventDate, today))}</span>
          </div>`
        : "";
      const isFormOpen = canEditPosts && state.openInfoForms.has(p.id);
      const isHighlighted = interactive && (String(state.highlightedPostId) === String(p.id));
      const fileSlotHTML = renderFileSlotHTML(p, isDraftPreview);

      const infosHTML = infos.length
        ? `
          <div class="infos-box">
            <p class="infos-title">Infos complémentaires (${infos.length}) — cliquer pour ouvrir la page du membre</p>
            <ul class="infos-list">
              ${infos.map((inf) => {
                const owner = inf.membre || inf.auteur || membre;
                const siteUrl = normalizeExternalSite(inf.site);
                return `
                  <li>
                    <button type="button" class="info-jump-btn" data-info-member="${esc(owner)}" data-info-site="${esc(siteUrl)}" title="Ouvrir la page de ${esc(owner)}${siteUrl ? ` puis son site (${esc(siteUrl)})` : ""}">${esc(inf.detail)}</button>
                    ${siteUrl ? `<span class="info-site-tag">🌐 Site</span>` : ""}
                    <span class="info-meta">— ${esc(owner)}${inf.date ? ` (${esc(formatDateFR(inf.date))})` : ""}</span>
                  </li>
                `;
              }).join("")}
            </ul>
          </div>
        `
        : "";

      const tagsHTML = tags.length
        ? `
          <div class="post-tags">
            ${tags.map((t) => `<span class="tag-pill" data-filter-tag="${esc(t)}" title="Filtrer par #${esc(t)}">#${esc(t)}</span>`).join("")}
          </div>
        `
        : "";

      const footerRightHTML = interactive
        ? `
          <div class="post-bot-right">
            <span class="file-slot">${fileSlotHTML}</span>
            ${canEditPosts ? `<button type="button" class="btn btn-sm btn-add-info" data-id="${esc(p.id)}">+ Info</button>` : ""}
            ${canEditThisPost ? `<button type="button" class="btn btn-sm btn-edit-post" data-id="${esc(p.id)}" title="Modifier cette annonce">✏️ Modifier</button>` : ""}
          </div>
        `
        : `
          <div class="post-bot-right">
            <span class="file-slot">${fileSlotHTML}</span>
          </div>
        `;

      const infoFormHTML = canEditPosts
        ? `
          <div class="add-info-form ${isFormOpen ? "open" : ""}" id="info-form-${esc(p.id)}">
            <div class="grid-2" style="margin-bottom: 8px;">
              <div>
                <label>Membre de l'info (sa page)</label>
                <input type="text" class="info-membre" value="${esc(state.profileName || membre)}" />
              </div>
              <div>
                <label>Date</label>
                <input type="date" class="info-date" value="${esc(today)}" />
              </div>
            </div>
            <div style="margin-bottom: 8px;">
              <label>Nouvelle information à ajouter (correction auto activée)</label>
              <input type="text" class="info-detail" placeholder="Ex. Mesure validée ou précision..." />
            </div>
            <div class="grid-2" style="margin-bottom: 8px;">
              <div>
                <label>Note sur sa page dédiée (optionnel)</label>
                <input type="text" class="info-page-note" placeholder="Ex. Détails et photos sur sa page..." />
              </div>
              <div>
                <label>Son site web (optionnel)</label>
                <input type="url" class="info-site" placeholder="Ex. https://son-site.fr" />
              </div>
            </div>
            <div style="margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;">
              <button type="button" class="btn btn-sm btn-grad btn-save-info" data-id="${esc(p.id)}">Ajouter l'info</button>
            </div>
            <div class="info-feedback" id="info-fb-${esc(p.id)}"></div>
          </div>
        `
        : "";

      const thumbnailSrc = buildArticleThumbnail(p);
      const optimizedCover = getOptimizedArticleCover(p.id);
      const cachedDeferredCover = deferredCoverCache.get(String(p.id)) || "";
      const deferredCover = Boolean(p.coverImageDeferred && !p.coverImage && !optimizedCover && !cachedDeferredCover);
      const transparentPixel = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
      const coverSrc = p.coverImage || optimizedCover || cachedDeferredCover || (deferredCover ? transparentPixel : thumbnailSrc);
      const isFirstScreenArticle = POSTS.indexOf(p) < 6;
      const deferredAttrs = deferredCover ? `data-cover-post-id="${esc(p.id)}" data-cover-priority="${isFirstScreenArticle ? "true" : "false"}" data-cover-deferred="true"` : "";
      const photoHTML = `<section class="article-preview" aria-label="Photo de l'annonce">
        <img class="article-thumbnail" ${deferredAttrs} src="${esc(coverSrc)}" alt="${esc(p.titre || p.sujet || "Article robotique")}" loading="${isFirstScreenArticle ? "eager" : "lazy"}" decoding="async" fetchpriority="${isFirstScreenArticle ? "high" : "auto"}">
      </section>`;
      const titleClass = "post-title";
      const likeShareHTML = isDraftPreview ? "" : `
        <div class="post-actions">
          <button type="button" class="btn-like${myLikes.has(String(p.id)) ? " liked" : ""}" data-like-post="${esc(p.id)}" aria-pressed="${myLikes.has(String(p.id)) ? "true" : "false"}" title="Bravo !">
            👍 <span class="like-count">${likeCountOf(p.id)}</span>
          </button>
          <button type="button" class="btn-share" data-share-post="${esc(p.id)}" title="Partager cette annonce">📤 Partager</button>
        </div>`;

      return `
        <article class="post ${isHighlighted ? "just-published" : ""}" data-id="${esc(p.id)}" data-interactive="${interactive ? "true" : "false"}">
          <div class="post-top">
            <div class="who">
              <span class="badge-annonce">${eventDate ? "Événement" : "Annonce"}</span>
              <span class="role-lbl">Membre</span>
              <button type="button" class="chip-membre" data-filter-membre="${esc(membre)}" title="Filtrer par ${esc(membre)}">${esc(membre)}</button>
            </div>
            <span class="date-badge" title="Date : ${esc(p.date)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                <line x1="16" y1="2" x2="16" y2="6"></line>
                <line x1="8" y1="2" x2="8" y2="6"></line>
                <line x1="3" y1="10" x2="21" y2="10"></line>
              </svg>
              <span>${esc(formatDateFR(p.date))}</span>
            </span>
          </div>
          ${eventHTML}
          ${photoHTML}
          ${(Array.isArray(p.photos) && p.photos.length) ? `<section class="post-gallery" aria-label="Photos supplémentaires de l'annonce">${p.photos.map((src, i) => `<img class="gallery-thumb" src="${esc(src)}" alt="Photo ${i + 2} de l'annonce" loading="lazy" decoding="async">`).join("")}</section>` : ""}
          ${p.titre ? `<h2 class="${titleClass}">${esc(p.titre)}</h2>` : ""}
${p.sujet ? `<p class="post-sujet"><strong>Sujet :</strong> <span>${esc(p.sujet)}</span></p>` : ""}
          ${p.texte ? `<p class="post-body clamped">${esc(p.texte)}</p><button type="button" class="btn-text-toggle" data-text-toggle="${esc(p.id)}" hidden>Tout afficher &darr;</button>` : ""}
          ${infosHTML}
          ${tagsHTML}
          <div class="post-bot">
            <span>${tags.length} tag(s) • ${infos.length} info(s)</span>
            ${likeShareHTML}
            ${footerRightHTML}
          </div>
          ${infoFormHTML}
        </article>
      `;
    }

    function updateFieldCounters() {
      const pairs = [
        ["a-titre", "cnt-titre"],
        ["a-sujet", "cnt-sujet"],
        ["a-texte", "cnt-texte"]
      ];
      for (const [inputId, counterId] of pairs) {
        const el = document.getElementById(inputId);
        const cnt = document.getElementById(counterId);
        if (el && cnt) {
          cnt.textContent = `${el.value.length} car.`;
        }
      }
    }

    function renderDraftTagPicker() {
      const poolEl = document.getElementById("a-tag-pool");
      const counterEl = document.getElementById("a-tag-counter");
      const allAvailable = [...new Set([...state.customTagPool, ...POSTS.flatMap((p) => p.tags || [])])]
        .filter((tag) => !state.deletedTags.has(String(tag || "").trim().toLowerCase().replace(/^#+/, "")))
        .sort((a, b) =>
        a.localeCompare(b, "fr")
      );

      const count = state.draftTags.size;
      counterEl.textContent = `${count} / 5 tag(s) affecté(s)`;
      counterEl.classList.toggle("full", count >= 5);

      if (!allAvailable.length) {
        poolEl.innerHTML = `<span class="tag-empty-hint">Aucun tag créé pour l'instant. Ajoutez le vôtre ci-dessous.</span>`;
        return;
      }

      poolEl.innerHTML = allAvailable
        .map((tag) => {
          const isOn = state.draftTags.has(tag);
          const disabled = !state.poolDeletionMode && !isOn && count >= 5 ? "disabled" : "";
          const deleteClass = state.poolDeletionMode ? " pool-delete" : "";
          const onClass = state.poolDeletionMode ? "" : (isOn ? "on" : "");
          const title = state.poolDeletionMode ? `Supprimer #${tag} de la liste` : (isOn ? `Retirer #${tag} de l'annonce` : `Affecter #${tag} a l'annonce`);
          return `<button type="button" class="tag-btn${deleteClass} ${onClass}" data-pick-tag="${esc(tag)}" title="${esc(title)}" ${disabled}>#${esc(tag)}</button>`;
        })
        .join("");

      poolEl.querySelectorAll("[data-pick-tag]").forEach((btn) => {
        btn.onclick = () => {
          const tag = btn.dataset.pickTag;
          if (state.poolDeletionMode) {
            removeTagFromPool(tag);
            return;
          }
          if (state.draftTags.has(tag)) {
            state.draftTags.delete(tag);
          } else if (state.draftTags.size < 5) {
            state.draftTags.add(tag);
          }
          renderDraftTagPicker();
          renderActuPreview();
        };
      });
    }

    function removeTagFromPool(tag) {
      const key = (t) => String(t || "").trim().toLowerCase().replace(/^#+/, "");
      const clean = key(tag);
      if (!clean) return;
      if (!window.confirm(`Supprimer #${clean} de la liste des tags ? Les annonces deja publiees ne seront pas modifiees.`)) return;
      state.deletedTags.add(clean);
      try { localStorage.setItem(DELETED_TAGS_KEY, JSON.stringify([...state.deletedTags])); } catch (_) {}
      for (const existing of [...state.customTagPool]) {
        if (key(existing) === clean) state.customTagPool.delete(existing);
      }
      try { localStorage.setItem(CUSTOM_TAG_POOL_KEY, JSON.stringify([...state.customTagPool])); } catch (_) {}
      for (const existing of [...state.draftTags]) {
        if (key(existing) === clean) state.draftTags.delete(existing);
      }
      renderDraftTagPicker();
      renderTagsBar();
      renderFeed();
      renderActuPreview();
    }

    function setPoolDeletionMode(on) {
      state.poolDeletionMode = Boolean(on);
      const btn = document.getElementById("btn-pool-delete-mode");
      const status = document.getElementById("a-tag-delete-status");
      if (btn) btn.setAttribute("aria-pressed", String(state.poolDeletionMode));
      if (status) {
        status.hidden = !state.poolDeletionMode;
        status.textContent = state.poolDeletionMode
          ? "Mode suppression : clique sur un tag pour le retirer de la liste."
          : "";
      }
      renderDraftTagPicker();
    }

    function readActuDraft() {
      const membre = formatReadableLine(document.getElementById("a-membre").value).text || state.profileName || "Membre";
      const date = document.getElementById("a-date").value || getLocalToday();
      const titre = formatReadableLine(document.getElementById("a-titre").value, { isTitleOrSubject: true }).text || "Nouvelle annonce du club";
      const sujet = formatReadableLine(document.getElementById("a-sujet").value, { isTitleOrSubject: true }).text || "Résumé du sujet de l'annonce...";
      const texte = String(document.getElementById("a-texte")?.value || "").trim();
      const tags = [...state.draftTags];
      return {
        id: "preview",
        date,
        titre,
        sujet,
        membre,
        tags,
        texte,
        eventDate: String(document.getElementById("a-event-date")?.value || "").trim(),
        coverImage: draftCoverDataUrl || "",
        photos: [...state.draftGalleryPhotos],
        fichier: state.draftAttachmentFile && draftAttachmentDataUrl
          ? {
            nom: state.draftAttachmentFile.name,
            taille: state.draftAttachmentFile.size,
            type: state.draftAttachmentFile.type || "application/octet-stream",
            dataUrl: draftAttachmentDataUrl
          }
          : "",
        infos: []
      };
    }

    function renderActuPreview() {
      updateFieldCounters();
      const draft = readActuDraft();
      const previewEl = document.getElementById("a-preview");
      previewEl.innerHTML = buildPostCardHTML(draft, { interactive: false, isDraftPreview: true });

      previewEl.querySelectorAll(".file-open-btn, .file-link").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          if (e.currentTarget.tagName === "A") e.preventDefault();
          openFileInfo(getPostFileInfo(draft, true), "preview");
        };
      });
    }

    function initSpaceStars() {
      const canvas = document.getElementById("space-canvas");
      const ctx = canvas.getContext("2d", { alpha: true });
      const pointerGlow = document.getElementById("pointer-glow");
      let stars = [];
      let shootingStars = [];
      let animationFrame = 0;
      let lastFrameTime = 0;
      let nextShootingStar = 0.8 + Math.random() * 1.2;
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
      const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, active: false };
      const pointerTrail = [];
      const starColors = ["230, 240, 255", "196, 181, 253", "147, 197, 253", "165, 243, 252", "255, 220, 245"];

      function buildStars() {
        const dpr = Math.min(window.devicePixelRatio || 1, 1);
        const w = window.innerWidth;
        const h = window.innerHeight;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const count = Math.min(200, Math.max(120, Math.floor((w * h) / 14000)));
        stars = Array.from({ length: count }, (_, i) => {
          const near = i % 4 === 0;
          const x = Math.random() * w;
          const y = Math.random() * h;
          return {
            x,
            y,
            r: near ? 2.3 + Math.random() * 1.2 : 0.9 + Math.random() * 0.65,
            alpha: near ? 0.76 + Math.random() * 0.22 : 0.4 + Math.random() * 0.34,
            color: starColors[Math.floor(Math.random() * starColors.length)],
            glow: i % 12 === 0,
            phase: Math.random() * Math.PI * 2,
            twinkleSpeed: 0.45 + Math.random() * 0.8,
            vx: (Math.random() - 0.5) * (near ? 22 : 8),
            vy: (Math.random() - 0.5) * (near ? 16 : 7)
          };
        });
      }

      function drawStars(time, deltaSeconds) {
        const w = window.innerWidth;
        const h = window.innerHeight;
        ctx.clearRect(0, 0, w, h);

        const motion = state.starsEnabled && !reducedMotion.matches;
        if (pointer.active && motion) {
          const easing = 1 - Math.exp(-8 * deltaSeconds);
          pointer.x += (pointer.targetX - pointer.x) * easing;
          pointer.y += (pointer.targetY - pointer.y) * easing;
        }
        const parallaxX = pointer.active && motion ? (w / 2 - pointer.x) * 0.012 : 0;
        const parallaxY = pointer.active && motion ? (h / 2 - pointer.y) * 0.012 : 0;

        for (const s of stars) {
          if (motion) {
            s.x += s.vx * deltaSeconds;
            s.y += s.vy * deltaSeconds;
            if (s.x < -4) s.x = w + 4;
            else if (s.x > w + 4) s.x = -4;
            if (s.y < -4) s.y = h + 4;
            else if (s.y > h + 4) s.y = -4;
          }

          const x = s.x + parallaxX;
          const y = s.y + parallaxY;
          const shimmer = motion ? 0.72 + Math.sin(time * s.twinkleSpeed + s.phase) * 0.28 : 1;
          const distanceToPointer = pointer.active && motion
            ? Math.hypot(pointer.x - x, pointer.y - y)
            : Infinity;
          const hover = Math.max(0, 1 - distanceToPointer / 190);
          const starRadius = s.r * (1 + hover * 0.5);
          const alpha = Math.min(1, s.alpha * shimmer + hover * 0.26);
          if (s.glow || hover > 0.08) {
            const haloRadius = starRadius * (3.6 + shimmer * 2 + hover * 2);
            const halo = ctx.createRadialGradient(x, y, 0, x, y, haloRadius);
            halo.addColorStop(0, `rgba(${s.color}, ${(alpha * (0.42 + hover * 0.4)).toFixed(3)})`);
            halo.addColorStop(1, `rgba(${s.color}, 0)`);
            ctx.fillStyle = halo;
            ctx.fillRect(x - haloRadius, y - haloRadius, haloRadius * 2, haloRadius * 2);
          }
          ctx.beginPath();
          ctx.arc(x, y, starRadius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(244, 249, 255, ${alpha.toFixed(3)})`;
          ctx.fill();

          if (alpha > 0.2 && (s.glow || hover > 0.4)) {
            const rayLength = starRadius * (s.glow ? 6 : 3.2) + hover * 8;
            ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(1, alpha * (s.glow ? 1 : 0.88) + hover * 0.18).toFixed(3)})`;
            ctx.lineWidth = (s.glow ? 3 : 1.9) + hover * 1.4;
            ctx.beginPath();
            ctx.moveTo(x - rayLength, y);
            ctx.lineTo(x + rayLength, y);
            ctx.moveTo(x, y - rayLength);
            ctx.lineTo(x, y + rayLength);
            ctx.stroke();
          }

          if (hover > 0.12) {
            const pulse = 0.72 + Math.sin(time * 9 + s.phase) * 0.28;
            const flare = hover * pulse;
            const haloRadius = 24 + flare * 34;
            const hoverHalo = ctx.createRadialGradient(x, y, starRadius, x, y, haloRadius);
            hoverHalo.addColorStop(0, `rgba(255, 255, 255, ${(flare * 0.72).toFixed(3)})`);
            hoverHalo.addColorStop(0.22, `rgba(103, 232, 249, ${(flare * 0.38).toFixed(3)})`);
            hoverHalo.addColorStop(0.58, `rgba(192, 132, 252, ${(flare * 0.18).toFixed(3)})`);
            hoverHalo.addColorStop(1, "rgba(167, 139, 250, 0)");
            ctx.fillStyle = hoverHalo;
            ctx.fillRect(x - haloRadius, y - haloRadius, haloRadius * 2, haloRadius * 2);

            const flareLength = 6 + flare * 22;
            ctx.beginPath();
            ctx.moveTo(x - flareLength, y);
            ctx.lineTo(x + flareLength, y);
            ctx.moveTo(x, y - flareLength);
            ctx.lineTo(x, y + flareLength);
            ctx.strokeStyle = `rgba(224, 242, 254, ${(flare * 0.86).toFixed(3)})`;
            ctx.lineWidth = 1 + flare * 1.8;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(x, y, 3 + flare * 9, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(196, 181, 253, ${(flare * 0.58).toFixed(3)})`;
            ctx.lineWidth = 1 + flare;
            ctx.stroke();
          }
        }

        if (pointer.active && motion) {
          pointerGlow.style.transform = `translate3d(${pointer.x - 220}px, ${pointer.y - 220}px, 0)`;

          for (const s of stars) {
            const x = s.x + parallaxX;
            const y = s.y + parallaxY;
            const distance = Math.hypot(pointer.x - x, pointer.y - y);
            if (distance < 220 && (s.glow || distance < 82)) {
              const strength = 1 - distance / 220;
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineTo(pointer.x, pointer.y);
              ctx.strokeStyle = `rgba(255, 255, 255, ${(strength * 0.85).toFixed(3)})`;
              ctx.lineWidth = 1.8 + strength * 1.5;
              ctx.stroke();
            }
          }
        }

        if (motion) {
          for (let i = pointerTrail.length - 1; i >= 0; i -= 1) {
            const particle = pointerTrail[i];
            particle.life += deltaSeconds;
            if (particle.life >= particle.duration) {
              pointerTrail.splice(i, 1);
              continue;
            }
            particle.x += particle.vx * deltaSeconds;
            particle.y += particle.vy * deltaSeconds;
            const alpha = 1 - particle.life / particle.duration;
            ctx.beginPath();
            ctx.arc(particle.x, particle.y, particle.r * alpha * 1.35, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${particle.color}, ${(alpha * 0.72).toFixed(3)})`;
            ctx.fill();
          }

          nextShootingStar -= deltaSeconds;
          if (nextShootingStar <= 0) {
            const x = Math.random() * w * 0.75;
            const y = Math.random() * h * 0.45;
            const vx = 210 + Math.random() * 90;
            const vy = 70 + Math.random() * 50;
            shootingStars.push({
              x,
              y,
              vx,
              vy,
              life: 0,
              duration: Math.min((w - x) / vx, (h - y) / vy)
            });
            nextShootingStar = 1.8 + Math.random() * 1.8;
          }

          shootingStars = shootingStars.filter((star) => star.life < star.duration);
          for (const star of shootingStars) {
            star.life += deltaSeconds;
            star.x += star.vx * deltaSeconds;
            star.y += star.vy * deltaSeconds;
            const progress = star.life / star.duration;
            const fade = 1 - progress;
            const length = 190 * (1 - progress * 0.28);
            const tailX = star.x - length;
            const tailY = star.y - length * star.vy / star.vx;
            const gradient = ctx.createLinearGradient(
              tailX, tailY, star.x, star.y
            );
            gradient.addColorStop(0, "rgba(186, 230, 253, 0)");
            gradient.addColorStop(0.55, `rgba(103, 232, 249, ${(fade * 0.24).toFixed(3)})`);
            gradient.addColorStop(0.88, `rgba(196, 181, 253, ${(fade * 0.62).toFixed(3)})`);
            gradient.addColorStop(1, `rgba(255, 255, 255, ${(fade * 0.96).toFixed(3)})`);
            ctx.beginPath();
            ctx.moveTo(tailX, tailY);
            ctx.lineTo(star.x, star.y);
            ctx.strokeStyle = gradient;
            ctx.lineWidth = 4.5;
            ctx.lineCap = "round";
            ctx.stroke();

            const haloRadius = 24 * fade + 5;
            const halo = ctx.createRadialGradient(star.x, star.y, 0, star.x, star.y, haloRadius);
            halo.addColorStop(0, `rgba(255, 255, 255, ${(fade * 0.9).toFixed(3)})`);
            halo.addColorStop(0.2, `rgba(165, 243, 252, ${(fade * 0.48).toFixed(3)})`);
            halo.addColorStop(1, "rgba(167, 139, 250, 0)");
            ctx.fillStyle = halo;
            ctx.fillRect(star.x - haloRadius, star.y - haloRadius, haloRadius * 2, haloRadius * 2);
          }
        }
      }

      function stopAnimation() {
        if (animationFrame) cancelAnimationFrame(animationFrame);
        animationFrame = 0;
        lastFrameTime = 0;
      }

      function animate(timestamp) {
        animationFrame = 0;
        if (!state.starsEnabled || document.hidden) {
          ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
          return;
        }

        if (lastFrameTime && timestamp - lastFrameTime < 1000 / 40) {
          animationFrame = requestAnimationFrame(animate);
          return;
        }

        const deltaSeconds = lastFrameTime
          ? Math.min((timestamp - lastFrameTime) / 1000, 1 / 30)
          : 0;
        lastFrameTime = timestamp;
        drawStars(timestamp / 1000, deltaSeconds);
        if (!reducedMotion.matches) animationFrame = requestAnimationFrame(animate);
      }

      function refreshAnimation() {
        stopAnimation();
        pointerGlow.style.opacity = state.starsEnabled && !reducedMotion.matches && pointer.active ? "0.38" : "0";
        if (!state.starsEnabled || document.hidden) {
          ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
          return;
        }
        if (reducedMotion.matches) drawStars(0, 0);
        else animationFrame = requestAnimationFrame(animate);
      }

      buildStars();
      refreshAnimation();
      window.addEventListener("resize", () => {
        buildStars();
        refreshAnimation();
      });
      window.addEventListener("pointermove", (event) => {
        if (event.pointerType === "touch") return;
        const previousX = pointer.targetX;
        const previousY = pointer.targetY;
        const distance = pointer.active ? Math.hypot(event.clientX - previousX, event.clientY - previousY) : 0;
        if (distance > 14) {
          const particles = Math.min(4, Math.floor(distance / 18));
          for (let i = 0; i < particles; i += 1) {
            const progress = (i + 1) / (particles + 1);
            pointerTrail.push({
              x: previousX + (event.clientX - previousX) * progress,
              y: previousY + (event.clientY - previousY) * progress,
              vx: (Math.random() - 0.5) * 20,
              vy: (Math.random() - 0.5) * 20,
              r: 1 + Math.random() * 1.5,
              color: starColors[Math.floor(Math.random() * starColors.length)],
              life: 0,
              duration: 0.45 + Math.random() * 0.45
            });
          }
          if (pointerTrail.length > 36) pointerTrail.splice(0, pointerTrail.length - 36);
        }
        if (!pointer.active) {
          pointer.x = event.clientX;
          pointer.y = event.clientY;
        }
        pointer.targetX = event.clientX;
        pointer.targetY = event.clientY;
        pointer.active = true;
        pointerGlow.style.opacity = state.starsEnabled && !reducedMotion.matches ? "0.38" : "0";
      }, { passive: true });
      document.addEventListener("pointerleave", () => {
        pointer.active = false;
        pointerGlow.style.opacity = "0";
      });
      document.addEventListener("visibilitychange", refreshAnimation);
      reducedMotion.addEventListener?.("change", refreshAnimation);
    }

    function getAllMembers() {
      const membersByName = new Map();
      const addMember = (rawName, preferDisplayName = false) => {
        const name = String(rawName || "").trim();
        if (!name) return;
        const key = name.toLocaleLowerCase("fr");
        if (deletedMembers.has(key)) return;
        if (preferDisplayName || !membersByName.has(key)) membersByName.set(key, name);
      };

      for (const name of registeredMembers) addMember(name);
      const currentName = String(state.profileName || "").trim();
      if (currentName && currentName.toLowerCase() !== "membre") addMember(currentName, true);
      for (const p of POSTS) {
        const m = getMembre(p);
        addMember(m);
        if (Array.isArray(p.infos)) {
          for (const inf of p.infos) {
            const im = inf?.membre ?? inf?.auteur;
            addMember(im);
          }
        }
      }
      return [...membersByName.values()].sort((a, b) => a.localeCompare(b, "fr"));
    }

    function renderSidebarLists() {
      const membres = getAllMembers();
      const sideMembersEl = document.getElementById("side-members-list");
      const sideMembersCount = document.getElementById("side-members-count");
      if (sideMembersCount) sideMembersCount.textContent = String(membres.length);

      if (!membres.length) {
        sideMembersEl.innerHTML = `<span class="tag-empty-hint" style="padding: 4px 6px;">Aucun membre pour le moment.</span>`;
      } else {
        sideMembersEl.innerHTML = membres
          .map((m) => {
            const isSelected = state.members.has(m);
            const count = POSTS.filter((p) => getMembre(p) === m).length;
            return `
              <button type="button" class="side-link-item ${isSelected ? "active" : ""}" data-side-member="${esc(m)}">
                <span>${esc(m)}</span>
                <span>${count}</span>
              </button>
            `;
          })
          .join("");

        sideMembersEl.querySelectorAll("[data-side-member]").forEach((btn) => {
          btn.onclick = () => {
            const m = btn.dataset.sideMember;
            if (state.members.has(m)) {
              state.members.delete(m);
            } else {
              state.members.add(m);
            }
            renderMembersDropdown();
            renderSidebarLists();
            renderFeed();
          };
        });
      }

      const sideBlogsEl = document.getElementById("side-blogs-list");
      const sideBlogsCount = document.getElementById("side-blogs-count");
      if (sideBlogsCount) sideBlogsCount.textContent = String(POSTS.length);

      const recentPosts = sortPostsNewestFirst([...POSTS]).slice(0, 6);

      if (!recentPosts.length) {
        sideBlogsEl.innerHTML = `
          <button type="button" class="side-empty-cta" id="btn-side-new-blog">
            ✨ Créer la première annonce
          </button>
        `;
        const quickBtn = document.getElementById("btn-side-new-blog");
        if (quickBtn) {
          quickBtn.onclick = () => setCreateAnnonceOpen(true);
        }
      } else {
        sideBlogsEl.innerHTML = recentPosts.map((p) => {
          const title = p.titre || p.sujet || `Annonce #${p.id}`;
              const { siteUrl, fileInfo } = resolveBlogTarget(p);
          const badgeHint = siteUrl
            ? `<span class="side-blog-pill">🌐 Site</span>`
            : fileInfo && fileInfo.name
              ? `<span class="side-blog-pill">📎 ${esc(fileInfo.name)}</span>`
              : `<span class="side-blog-pill">Ouvrir</span>`;

          return `
            <button type="button" class="side-blog-card" data-jump-post="${esc(p.id)}" title="Ouvrir : ${esc(title)}">
              <div class="side-blog-card-top">
                <span class="side-blog-author">${esc(getMembre(p))}</span>
                <span class="side-blog-arrow" aria-hidden="true">→</span>
              </div>
              <span class="side-blog-title">${esc(title)}</span>
              <div class="side-blog-foot">
                <span>${esc(formatDateFR(p.date))}</span>
                ${badgeHint}
              </div>
            </button>
          `;
        }).join("");

        sideBlogsEl.querySelectorAll("[data-jump-post]").forEach((btn) => {
          btn.onclick = () => {
            openBlogSiteOrPage(btn.dataset.jumpPost, { launchExternal: false });
          };
        });
      }
    }

    function renderMembersDropdown() {
      const listEl = document.getElementById("f-members");
      const labelEl = document.getElementById("dd-members-label");
      const membres = getAllMembers();

      for (const m of [...state.members]) {
        if (!membres.includes(m)) state.members.delete(m);
      }

      const selectedList = [...state.members];
      if (!selectedList.length) {
        labelEl.textContent = "Tous les membres";
      } else if (selectedList.length <= 2) {
        labelEl.textContent = `Membres : ${selectedList.join(", ")}`;
      } else {
        labelEl.textContent = `${selectedList.length} membres sélectionnés`;
      }

      if (!membres.length) {
        listEl.innerHTML = `<span class="tag-empty-hint" style="padding: 8px;">Aucun membre disponible.</span>`;
        return;
      }

      listEl.innerHTML = membres
        .map((m) => {
          const isChecked = state.members.has(m);
          return `
            <label class="dd-item ${isChecked ? "checked" : ""}">
              <input type="checkbox" class="dd-member-cb" value="${esc(m)}" ${isChecked ? "checked" : ""} />
              <span>${esc(m)}</span>
            </label>
          `;
        })
        .join("");

      listEl.querySelectorAll(".dd-member-cb").forEach((cb) => {
        cb.onchange = () => {
          const m = cb.value;
          if (cb.checked) {
            state.members.add(m);
          } else {
            state.members.delete(m);
          }
          renderMembersDropdown();
          renderSidebarLists();
          renderFeed();
        };
      });
    }

    function renderTagsBar() {
      const bar = document.getElementById("f-tags");
      const picked = document.getElementById("tags-picked");
      const allTags = [...new Set([...state.customTagPool, ...POSTS.flatMap((p) => p.tags || [])])]
        .filter(tag => !state.hiddenFilterTags.has(String(tag).trim().toLocaleLowerCase("fr")))
        .filter(tag => !state.deletedTags.has(String(tag || "").trim().toLowerCase().replace(/^#+/, "")))
        .sort((a, b) => a.localeCompare(b, "fr"));

      for (const t of [...state.tags]) {
        if (!allTags.includes(t)) state.tags.delete(t);
      }

      picked.textContent = `${state.tags.size} sélectionné(s)`;
      if (!allTags.length) {
        bar.innerHTML = `<span class="tag-empty-hint">Aucun tag créé pour l'instant.</span>`;
        return;
      }

      bar.innerHTML = allTags.map((t) => {
        const active = state.tagDeletionMode
          ? (state.tagsToDelete.has(t) ? "on tag-delete-selected" : "")
          : (state.tags.has(t) ? "on" : "");
        const title = state.tagDeletionMode ? `Choisir #${t} pour suppression` : `Filtrer par #${t}`;
        return `<button type="button" class="tag-btn ${active}" data-tag="${esc(t)}" title="${esc(title)}">#${esc(t)}</button>`;
      }).join("");

      bar.querySelectorAll(".tag-btn").forEach((b) => {
        b.onclick = () => {
          const t = b.dataset.tag;
          if (state.tagDeletionMode) {
            if (state.tagsToDelete.has(t)) state.tagsToDelete.delete(t); else state.tagsToDelete.add(t);
            const confirmButton = document.getElementById("btn-tag-delete-confirm");
            confirmButton.hidden = !state.tagsToDelete.size;
            renderTagsBar();
            return;
          }
          state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t);
          renderTagsBar();
          renderFeed();
        };
      });
    }

    document.addEventListener("DOMContentLoaded", () => {
      const lightbox = document.getElementById("photo-lightbox");
      const lightboxImg = document.getElementById("lightbox-img");
      function openPhotoLightbox(src, alt) {
        if (!lightbox || !lightboxImg || !src || src.startsWith("data:image/gif") || src.startsWith("data:image/svg")) return;
        lightboxImg.src = src;
        lightboxImg.alt = alt || "Photo agrandie de l'annonce";
        lightbox.hidden = false;
        document.body.style.overflow = "hidden";
      }
      function closePhotoLightbox() {
        if (!lightbox || lightbox.hidden) return;
        lightbox.hidden = true;
        lightboxImg.removeAttribute("src");
        document.body.style.overflow = "";
      }
      if (lightbox) {
        lightbox.addEventListener("click", (e) => {
          if (e.target === lightbox || (e.target.closest && e.target.closest("#btn-lightbox-close"))) closePhotoLightbox();
        });
        document.addEventListener("keydown", (e) => {
          if (e.key === "Escape") closePhotoLightbox();
        });
        document.addEventListener("click", (e) => {
          const img = e.target && e.target.closest ? e.target.closest(".article-thumbnail, .gallery-thumb") : null;
          if (!img) return;
          const src = img.currentSrc || img.src;
          if (!src || src.startsWith("data:image/gif") || src.startsWith("data:image/svg")) return;
          e.stopPropagation();
          openPhotoLightbox(src, img.alt);
        }, true);
      }
      const backTopBtn = document.getElementById("btn-back-top");
      if (backTopBtn) {
        const updateBackTop = () => { backTopBtn.hidden = window.scrollY < 600; };
        window.addEventListener("scroll", updateBackTop, { passive: true });
        updateBackTop();
        backTopBtn.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    function bindFeedOrPageEvents(container) {
      const today = getLocalToday();

      container.querySelectorAll("[data-like-post]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          btn.classList.remove("pop");
          void btn.offsetWidth;
          btn.classList.add("pop");
          void toggleLike(btn.dataset.likePost);
        };
      });

      container.querySelectorAll("[data-share-post]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          void sharePost(btn.dataset.sharePost, btn);
        };
      });

      container.querySelectorAll(".btn-edit-post").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          if (startEditPostRef) startEditPostRef(btn.dataset.id);
        };
      });

      container.querySelectorAll(".post-body.clamped").forEach((body) => {
        const toggle = body.nextElementSibling && body.nextElementSibling.matches(".btn-text-toggle") ? body.nextElementSibling : null;
        if (!toggle) return;
        if (body.scrollHeight > body.clientHeight + 4) {
          toggle.hidden = false;
          toggle.onclick = (e) => {
            e.stopPropagation();
            const isExpanded = body.classList.toggle("expanded");
            body.classList.toggle("clamped", !isExpanded);
            toggle.innerHTML = isExpanded ? "R&eacute;duire &uarr;" : "Tout afficher &darr;";
          };
        } else {
          body.classList.remove("clamped");
        }
      });

      container.querySelectorAll(".info-membre").forEach((inp) => {
        inp.addEventListener("input", () => {
          inp.dataset.synced = "1";
        });
      });

      container.querySelectorAll(".info-jump-btn").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          openMemberPageFromInfo(btn.dataset.infoMember, btn.dataset.infoSite);
        };
      });


      container.querySelectorAll("article.post[data-interactive='true']").forEach((card) => {
        card.onclick = (e) => {
          if (e.target.closest("button, a, input, select, textarea, .tag-pill, .chip-membre, .add-info-form")) {
            return;
          }
          openBlogSiteOrPage(card.dataset.id, { launchExternal: true });
        };
      });

      container.querySelectorAll(".file-open-btn, .file-link").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          if (e.currentTarget.tagName === "A") e.preventDefault();
          const postId = btn.dataset.openPost;
          if (btn.dataset.draft === "1") {
            openFileInfo(getPostFileInfo(readActuDraft(), true), postId);
            return;
          }
          const post = POSTS.find((item) => String(item.id) === String(postId));
          if (!post) return;
          void openPostAttachment(post);
        };
      });

      container.querySelectorAll("[data-filter-membre]").forEach((chip) => {
        chip.onclick = (e) => {
          e.stopPropagation();
          const m = chip.dataset.filterMembre;
          state.members.has(m) ? state.members.delete(m) : state.members.add(m);
          renderMembersDropdown();
          renderSidebarLists();
          renderFeed();
        };
      });

      container.querySelectorAll("[data-filter-tag]").forEach((pill) => {
        pill.onclick = (e) => {
          e.stopPropagation();
          const t = pill.dataset.filterTag;
          state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t);
          renderTagsBar();
          renderFeed();
        };
      });


      container.querySelectorAll(".btn-add-info").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const id = btn.dataset.id;
          state.openInfoForms.has(id) ? state.openInfoForms.delete(id) : state.openInfoForms.add(id);
          renderFeed();
          const inputDetail = container.querySelector(`#info-form-${CSS.escape(id)} .info-detail`);
          if (state.openInfoForms.has(id) && inputDetail) inputDetail.focus();
        };
      });

      container.querySelectorAll(".btn-save-info").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const id = btn.dataset.id;
          const post = POSTS.find((item) => String(item.id) === String(id));
          const form = container.querySelector(`#info-form-${CSS.escape(id)}`);
          if (!post || !form) return;

          const membreRes = formatReadableLine(form.querySelector(".info-membre").value);
          const membre = membreRes.text || state.profileName || "Membre";
          const date = form.querySelector(".info-date").value || today;
          const detailRes = formatReadableLine(form.querySelector(".info-detail").value, { addFinalPeriod: true });
          const detail = detailRes.text;
          const pageNote = formatReadableLine(form.querySelector(".info-page-note")?.value || "", { addFinalPeriod: true }).text;
          const site = normalizeExternalSite(form.querySelector(".info-site")?.value || "");

          if (!detail) {
            const fb = form.querySelector(".info-feedback");
            if (fb) {
              fb.className = "info-feedback err";
              fb.textContent = "Écrivez une information avant de l'ajouter.";
            }
            return;
          }

          if (!Array.isArray(post.infos)) post.infos = [];
          post.infos.push({ date, membre, detail, pageNote, site });
          state.highlightedPostId = id;
          savePosts();
          renderMembersDropdown();
          renderSidebarLists();
          renderFeed();
          if (state.activeMemberPage) renderMemberPage();
        };
      });
    }

    const deferredCoverLoads = new Set();
    const deferredCoverCache = new Map();
    async function fetchDeferredCover(postId) {
      const id = String(postId || "");
      if (!id) return;
      const cached = deferredCoverCache.get(id);
      if (cached) {
        document.querySelectorAll("img[data-cover-post-id]").forEach(img => {
          if (img.dataset.coverPostId === id) { img.src = cached; img.removeAttribute("data-cover-deferred"); img.removeAttribute("data-cover-post-id"); }
        });
        return;
      }
      if (deferredCoverLoads.has(id)) return;
      deferredCoverLoads.add(id);
      try {
        const { data, error } = await supabaseClient.rpc("get_post_cover_image", { p_post_id: id });
        if (error || typeof data !== "string" || !data.startsWith("data:image/")) {
          deferredCoverLoads.delete(id);
          console.warn("La couverture diff?r?e n?a pas pu ?tre r?cup?r?e :", id, error?.message || "image absente");
          return;
        }
        deferredCoverCache.set(id, data);
        document.querySelectorAll("img[data-cover-post-id]").forEach(img => {
          if (img.dataset.coverPostId !== id) return;
          img.src = data;
          img.removeAttribute("data-cover-deferred");
          img.removeAttribute("data-cover-post-id");
        });
      } catch (error) {
        deferredCoverLoads.delete(id);
        console.warn("Photo d?annonce indisponible :", id, error?.message || error);
      }
    }
    function observeDeferredCovers(container) {
      const images = [...container.querySelectorAll("img[data-cover-post-id]")];
      if (!images.length) return;
      const priorityImages = images.filter(img => img.dataset.coverPriority === "true");
      priorityImages.forEach(img => void fetchDeferredCover(img.dataset.coverPostId));
      const laterImages = images.filter(img => img.dataset.coverPriority !== "true");
      if (!laterImages.length) return;
      if (!("IntersectionObserver" in window)) {
        laterImages.forEach(img => void fetchDeferredCover(img.dataset.coverPostId));
        return;
      }
      const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          const img = entry.target;
          observer.unobserve(img);
          void fetchDeferredCover(img.dataset.coverPostId);
        });
      }, { rootMargin: "500px 0px" });
      laterImages.forEach(img => observer.observe(img));
    }

    function likeCountOf(postId) {
      return likeCounts.get(String(postId)) || 0;
    }

    function updateLikeBadges() {
      document.querySelectorAll("[data-like-post]").forEach((btn) => {
        const id = btn.dataset.likePost;
        const countEl = btn.querySelector(".like-count");
        if (countEl) countEl.textContent = String(likeCountOf(id));
        btn.classList.toggle("liked", myLikes.has(id));
        btn.setAttribute("aria-pressed", myLikes.has(id) ? "true" : "false");
      });
    }

    async function flushPendingLikes() {
      if (!CLOUD_POSTS_ENABLED || !pendingLikes.size) return;
      for (const id of [...pendingLikes]) {
        try {
          const { error } = await supabaseClient.from("post_likes").insert({ post_id: id, voter_id: voterId });
          if (error) throw error;
          pendingLikes.delete(id);
          persistPendingLikes();
          likeCounts.set(id, (likeCounts.get(id) || 0) + 1);
        } catch (error) {
          const code = error?.code || "";
          if (code === "23505") {
            pendingLikes.delete(id);
            persistPendingLikes();
          } else {
            console.warn("Resynchronisation d'un like impossible :", error?.message || error);
            break;
          }
        }
      }
      updateLikeBadges();
    }

    async function loadLikes() {
      if (!CLOUD_POSTS_ENABLED) return;
      try {
        const { data, error } = await supabaseClient.from("post_likes").select("post_id, voter_id");
        if (error) throw error;
        likeCounts.clear();
        myLikes.clear();
        for (const row of data || []) {
          likeCounts.set(row.post_id, (likeCounts.get(row.post_id) || 0) + 1);
          if (row.voter_id === voterId) myLikes.add(row.post_id);
        }
        likesRetryCount = 0;
        updateLikeBadges();
        void flushPendingLikes();
      } catch (error) {
        console.warn("Chargement des likes impossible :", error?.message || error);
        if (likesRetryCount < 3) {
          likesRetryCount += 1;
          setTimeout(() => void loadLikes(), 15000 * likesRetryCount);
        }
      }
    }

    async function toggleLike(postId) {
      const id = String(postId);
      const wasMine = myLikes.has(id);
      if (wasMine) {
        myLikes.delete(id);
        likeCounts.set(id, Math.max(0, (likeCounts.get(id) || 1) - 1));
      } else {
        myLikes.add(id);
        likeCounts.set(id, (likeCounts.get(id) || 0) + 1);
      }
      updateLikeBadges();
      if (!CLOUD_POSTS_ENABLED) return;
      try {
        if (wasMine) {
          const { error } = await supabaseClient.from("post_likes").delete().eq("post_id", id).eq("voter_id", voterId);
          if (error) throw error;
        } else {
          const { error } = await supabaseClient.from("post_likes").insert({ post_id: id, voter_id: voterId });
          if (error) throw error;
          pendingLikes.delete(id);
          persistPendingLikes();
        }
      } catch (error) {
        console.warn("Like impossible :", error?.message || error);
        if (wasMine) {
          myLikes.add(id);
          likeCounts.set(id, (likeCounts.get(id) || 0) + 1);
        } else {
          pendingLikes.add(id);
          persistPendingLikes();
        }
        updateLikeBadges();
        void loadLikes();
      }
    }

    function postShareUrl(postId) {
      return location.origin + location.pathname + "?post=" + encodeURIComponent(postId);
    }

    async function sharePost(postId, btn) {
      const post = POSTS.find((item) => String(item.id) === String(postId));
      const url = postShareUrl(postId);
      const titre = post?.titre || "Annonce du club robotique";
      if (navigator.share) {
        try {
          await navigator.share({ title: titre, text: post?.sujet || titre, url });
          return;
        } catch (_) { return; }
      }
      try {
        await navigator.clipboard.writeText(url);
        if (btn) {
          const old = btn.textContent;
          btn.textContent = "✅ Lien copié !";
          setTimeout(() => { btn.textContent = old; }, 1600);
        }
      } catch (_) {}
    }

    const normalizeSearch = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

    function renderFeed() {
      sortPostsNewestFirst(POSTS);
      syncProfileUI();
      const feed = document.getElementById("feed");
      const chosenTags = [...state.tags];
      const chosenMembers = [...state.members];
      const today = getLocalToday();
      const searchQuery = normalizeSearch(state.search);

      const list = POSTS.filter((p) => {
        const tags = Array.isArray(p.tags) ? p.tags : [];
        const membre = getMembre(p);
        if (chosenMembers.length && !chosenMembers.includes(membre)) return false;
        if (searchQuery) {
          const haystack = normalizeSearch([
            p.titre,
            p.sujet,
            p.texte,
            membre,
            ...tags,
            ...(Array.isArray(p.infos) ? p.infos.map((info) => info?.detail || "") : [])
          ].join(" "));
          if (!haystack.includes(searchQuery)) return false;
        }
        if (chosenTags.length) {
          const matchTags = state.mode === "all"
            ? chosenTags.every((t) => tags.includes(t))
            : chosenTags.some((t) => tags.includes(t));
          if (!matchTags) return false;
        }
        return true;
      });

      document.getElementById("count").textContent = `${list.length} / ${POSTS.length} annonce(s)`;

      if (!list.length) {
        feed.innerHTML = `<div class="panel empty">${POSTS.length ? "Aucune annonce trouvée avec ces filtres." : "Aucune annonce publiée. Cliquez sur « + Nouvelle annonce » pour publier votre première annonce !"}</div>`;
        return;
      }

      feed.innerHTML = list.map((p) => buildPostCardHTML(p, { interactive: true, today })).join("");
      bindFeedOrPageEvents(feed);
      observeDeferredCovers(feed);
    }

    function initSettings() {
      const spellChk = document.getElementById("opt-spell");
      const starsChk = document.getElementById("opt-stars");
      const fontSel = document.getElementById("opt-font");
      const glowRange = document.getElementById("opt-glow");
      const themeButtons = Array.from(document.querySelectorAll("[data-theme-choice]"));
      let savedSettings = {};
      try {
        const parsedSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
        if (parsedSettings && typeof parsedSettings === "object" && !Array.isArray(parsedSettings)) {
          savedSettings = parsedSettings;
        }
      } catch (error) {
        console.warn("Préférences du site illisibles :", error);
      }

      state.autoSpellEnabled = savedSettings.autoSpellEnabled !== false;
      state.starsEnabled = savedSettings.starsEnabled !== false;
      spellChk.checked = state.autoSpellEnabled;
      starsChk.checked = state.starsEnabled;
      const fontScale = ["0.95", "1", "1.1"].includes(String(savedSettings.fontScale))
        ? String(savedSettings.fontScale)
        : "1";
      const storedGlow = Number(savedSettings.glow);
      const glow = Number.isFinite(storedGlow) ? Math.min(150, Math.max(25, storedGlow)) : 100;
      fontSel.value = fontScale;
      glowRange.value = String(glow);
      document.documentElement.style.setProperty("--font-scale", fontScale);
      document.documentElement.style.setProperty("--violet-glow", String(glow / 100));
      document.documentElement.classList.toggle("stars-disabled", !state.starsEnabled);
      const saveSettings = () => {
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify({
            autoSpellEnabled: state.autoSpellEnabled,
            starsEnabled: state.starsEnabled,
            fontScale: fontSel.value,
            glow: Number(glowRange.value),
            theme: document.documentElement.getAttribute("data-theme") || "violet"
          }));
        } catch (error) {
          console.warn("Préférences du site non sauvegardées :", error);
        }
      };

      const applyTheme = (theme, persist = true) => {
        const selected = ["violet", "blue", "light"].includes(theme) ? theme : "violet";
        const root = document.documentElement;
        root.setAttribute("data-theme", selected);
        const palettes = {
          violet: {bg:"#070b17",card:"rgba(9,17,31,.76)",elev:"rgba(13,22,40,.84)",hover:"rgba(20,35,58,.88)",border:"rgba(255,157,224,.28)",strong:"rgba(255,201,226,.68)",text:"#f8fafc",muted:"#ffdff0",dim:"#e089bb",accent:"#ff2e88",bright:"#ffeef6",soft:"rgba(255,46,136,.18)",nebula:"radial-gradient(ellipse 58% 46% at 12% 16%,rgba(34,211,238,.22),transparent 72%),radial-gradient(ellipse 52% 44% at 88% 28%,rgba(45,226,214,.2),transparent 72%),radial-gradient(ellipse 68% 46% at 52% 100%,rgba(14,116,144,.18),transparent 78%),linear-gradient(145deg,#050914,#091323 52%,#060b17)"},
          blue: {bg:"#06101b",card:"rgba(8,19,35,.8)",elev:"rgba(12,27,46,.86)",hover:"rgba(19,41,66,.9)",border:"rgba(96,165,250,.3)",strong:"rgba(147,197,253,.72)",text:"#eff6ff",muted:"#c8dcf7",dim:"#91a9c8",accent:"#3b82f6",bright:"#dbeafe",soft:"rgba(59,130,246,.18)",nebula:"radial-gradient(ellipse 58% 46% at 12% 16%,rgba(34,211,238,.2),transparent 72%),radial-gradient(ellipse 52% 44% at 88% 28%,rgba(59,130,246,.22),transparent 72%),radial-gradient(ellipse 68% 46% at 52% 100%,rgba(14,116,144,.18),transparent 78%),linear-gradient(145deg,#040b16,#071526 52%,#040914)"},
          light: {bg:"#eef2fb",card:"rgba(255,255,255,.96)",elev:"#ffffff",hover:"#fff1f7",border:"rgba(100,116,139,.25)",strong:"rgba(199,24,126,.5)",text:"#172033",muted:"#39465c",dim:"#64748b",accent:"#c2187e",bright:"#9c1460",soft:"rgba(199,24,126,.1)",nebula:"radial-gradient(ellipse 58% 46% at 12% 16%,rgba(103,232,249,.2),transparent 72%),radial-gradient(ellipse 52% 44% at 88% 28%,rgba(255,167,214,.22),transparent 72%),radial-gradient(ellipse 68% 46% at 52% 100%,rgba(186,230,253,.2),transparent 78%),linear-gradient(145deg,#f8fbff,#edf4fa 52%,#f3f5fb)"}
        };
        const p = palettes[selected];
        const vars = {"--bg-base":p.bg,"--card":p.card,"--card-elev":p.elev,"--card-hover":p.hover,"--border":p.border,"--border-strong":p.strong,"--text":p.text,"--muted":p.muted,"--dim":p.dim,"--accent":p.accent,"--accent-bright":p.bright,"--accent-soft":p.soft};
        Object.entries(vars).forEach(([key,value]) => root.style.setProperty(key,value));
        const nebula = document.querySelector(".bg-nebula");
        if (nebula) nebula.style.background = p.nebula;
        document.body.style.backgroundColor = p.bg;
        document.body.style.color = p.text;
        themeButtons.forEach(button => button.setAttribute("aria-pressed",String(button.dataset.themeChoice === selected)));
        if (persist) {
          try { localStorage.setItem("crof_theme_v1", selected); }
          catch (error) { console.warn("Préférence thème non sauvegardée :", error); }
          saveSettings();
        }
      };
      let savedTheme = "violet";
      try {
        savedTheme = localStorage.getItem("crof_theme_v1") || savedSettings.theme || "violet";
      } catch (error) {
        console.warn("Préférence thème illisible :", error);
      }
      applyTheme(savedTheme,false);
      themeButtons.forEach(button => button.addEventListener("click",() => applyTheme(button.dataset.themeChoice)));
      const glowVal = document.getElementById("glow-val");
      glowVal.textContent = `${glow}%`;
      const starCanvas = document.getElementById("space-canvas");
      if (starCanvas) starCanvas.style.visibility = state.starsEnabled ? "visible" : "hidden";

      spellChk.onchange = (e) => {
        state.autoSpellEnabled = e.target.checked;
        saveSettings();
        renderActuPreview();
      };
      starsChk.onchange = (e) => {
        state.starsEnabled = e.target.checked;
        document.documentElement.classList.toggle("stars-disabled", !state.starsEnabled);
        if (starCanvas) starCanvas.style.visibility = state.starsEnabled ? "visible" : "hidden";
        saveSettings();
        if (state.starsEnabled) window.dispatchEvent(new Event("resize"));
      };
      fontSel.onchange = (e) => {
        document.documentElement.style.setProperty("--font-scale", e.target.value);
        saveSettings();
      };
      glowRange.oninput = (e) => {
        const pct = Number(e.target.value);
        glowVal.textContent = `${pct}%`;
        document.documentElement.style.setProperty("--violet-glow", String(pct / 100));
        saveSettings();
      };
    }

    document.addEventListener("DOMContentLoaded", () => {
      renderProfileDeleteSelect();
      const adminDiscloseBtn = document.getElementById("btn-admin-disclose");
      const adminAuthContent = document.getElementById("admin-auth-content");
      if (adminDiscloseBtn && adminAuthContent) {
        adminDiscloseBtn.addEventListener("click", () => {
          const willShow = adminAuthContent.hidden;
          adminAuthContent.hidden = !willShow;
          adminDiscloseBtn.setAttribute("aria-expanded", String(willShow));
        });
      }
      const adminLoginForm = document.getElementById("admin-login-form");
      adminLoginForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const status = document.getElementById("admin-auth-status");
        const loginButton = document.getElementById("btn-admin-login");
        const rawIdentifiant = document.getElementById("admin-email").value.trim();
        const email = rawIdentifiant.includes("@")
          ? rawIdentifiant
          : `${rawIdentifiant.toLowerCase()}@crof.local`;
        const passwordInput = document.getElementById("admin-password");
        if (status) {
          status.className = "profile-delete-status";
          status.textContent = "Vérification du compte…";
        }
        loginButton.disabled = true;
        try {
          const { error } = await supabaseClient.auth.signInWithPassword({
            email,
            password: passwordInput.value
          });
          if (error) throw error;
          if (await refreshAdminAuthState()) adminLoginForm.reset();
        } catch (error) {
          console.error("Connexion admin impossible :", error);
          if (status) {
            status.className = "profile-delete-status err";
            status.textContent = `Connexion impossible : ${error.message || "erreur Supabase"}.`;
          }
        } finally {
          loginButton.disabled = false;
        }
      });

      const adminMemberSelect = document.getElementById("admin-member-select");
      const promoteAdminButton = document.getElementById("btn-admin-promote");
      const demoteAdminButton = document.getElementById("btn-admin-demote");
      if (adminMemberSelect && promoteAdminButton && demoteAdminButton) {
        adminMemberSelect.addEventListener("change", () => renderAdminManageUi());
        promoteAdminButton.addEventListener("click", () => void handleSetAdmin(true));
        demoteAdminButton.addEventListener("click", () => void handleSetAdmin(false));
      }

      document.getElementById("btn-admin-logout").onclick = async () => {
        const status = document.getElementById("admin-auth-status");
        try {
          const { error } = await supabaseClient.auth.signOut();
          if (error) throw error;
          await refreshAdminAuthState();
          renderAdminAuthUi("Déconnecté.");
        } catch (error) {
          console.error("Déconnexion admin impossible :", error);
          if (status) {
            status.className = "profile-delete-status err";
            status.textContent = `Déconnexion impossible : ${error.message || "erreur Supabase"}.`;
          }
        }
      };

      if (CLOUD_POSTS_ENABLED) {
        supabaseClient.auth.onAuthStateChange(() => {
          adminAuthCheckVersion += 1;
          authenticatedAdmin = null;
          renderAdminAuthUi();
          setTimeout(() => { void refreshAdminAuthState(); }, 0);
        });
        void refreshAdminAuthState();
      } else {
        renderAdminAuthUi("Supabase est indisponible.", "err");
      }

      void loadMemberDirectory();
      subscribeToMemberChanges();
      initSettings();
      try {
        const pendingProfileName = localStorage.getItem(PROFILE_REGISTRATION_PENDING_KEY) || "";
        if (isValidMemberName(state.profileName) && pendingProfileName === state.profileName.toLowerCase()) {
          void registerMemberName(state.profileName).then((result) => {
            if (!result.ok) {
              const profileStatus = document.getElementById("profile-name-status");
              if (profileStatus && !profileStatus.textContent.trim()) {
                profileStatus.className = "profile-delete-status err";
                profileStatus.textContent = "La synchronisation du pseudo reste en attente : " + result.message;
              }
            }
          });
        }
      } catch (error) {
        console.warn("Impossible de reprendre la synchronisation du pseudo :", error);
      }
      syncProfileUI();
      renderMembersDropdown();
      renderSidebarLists();
      renderTagsBar();
      renderFeed();

      window.addEventListener("storage", (e) => {
        if (e.key === STORAGE_KEY) {
          const fresh = loadInitialPosts();
          POSTS.splice(0, POSTS.length, ...fresh);
          renderProfileDeleteSelect();
          renderMembersDropdown();
          renderSidebarLists();
          renderTagsBar();
          renderDraftTagPicker();
          renderFeed();
          if (state.activeMemberPage) renderMemberPage();
        } else if (e.key === PROFILE_KEY) {
          const prof = loadProfile();
          state.profileName = prof.name;
          markProfileRegistrationPending(prof.name);
          syncProfileUI();
          renderProfileDeleteSelect();
          renderMembersDropdown();
          renderSidebarLists();
          renderFeed();
          renderActuPreview();
          void registerMemberName(prof.name).then((result) => {
            if (!result.ok) {
              const status = document.getElementById("profile-name-status");
              status.className = "profile-delete-status err";
              status.textContent = result.message;
            }
          });
        }
      });

      const sidebarAccordionKey = "crof-sidebar-accordion-v1";
      let savedAccordionState = {};
      try {
        savedAccordionState = JSON.parse(localStorage.getItem(sidebarAccordionKey) || "{}");
      } catch (_) {
        savedAccordionState = {};
      }
      document.querySelectorAll("[data-acc-target]").forEach((btn) => {
        const group = document.getElementById(btn.dataset.accTarget);
        if (group && typeof savedAccordionState[btn.dataset.accTarget] === "boolean") {
          group.classList.toggle("collapsed", !savedAccordionState[btn.dataset.accTarget]);
          btn.setAttribute("aria-expanded", String(savedAccordionState[btn.dataset.accTarget]));
        }
        btn.onclick = () => {
          if (!group) return;
          const isCollapsed = group.classList.toggle("collapsed");
          btn.setAttribute("aria-expanded", String(!isCollapsed));
          savedAccordionState[btn.dataset.accTarget] = !isCollapsed;
          try {
            localStorage.setItem(sidebarAccordionKey, JSON.stringify(savedAccordionState));
          } catch (_) {}
        };
      });

      let profileSaveInProgress = false;
      const profileSaveButton = document.getElementById("btn-save-profile");
      const applyProfileName = async () => {
        if (profileSaveInProgress) return;
        const inputEl = document.getElementById("profile-name-input");
        const formatted = formatReadableLine(inputEl.value).text;
        const status = document.getElementById("profile-name-status");
        if (!isValidMemberName(formatted)) {
          status.className = "profile-delete-status err";
          status.textContent = "Pseudo invalide : utilise 1 à 32 lettres, chiffres, espaces, points, tirets ou soulignements.";
          return;
        }

        profileSaveInProgress = true;
        if (profileSaveButton) profileSaveButton.disabled = true;
        const savedLocally = saveProfile(formatted);
        const pendingSaved = markProfileRegistrationPending(formatted);
        state.profileName = formatted;
        const localMembreField = document.getElementById("a-membre");
        if (localMembreField) localMembreField.value = formatted;
        syncProfileUI();
        status.className = "profile-delete-status";
        status.textContent = "Enregistrement du pseudo sur cet appareil et synchronisation avec le serveur…";

        try {
          const registration = await registerMemberName(formatted);
          if (!registration.ok) {
            status.className = "profile-delete-status err";
            status.textContent = (savedLocally
              ? "Pseudo conservé sur cet appareil, mais non synchronisé. "
              : "Pseudo non conservé sur cet appareil. ") + registration.message +
              (pendingSaved ? " La synchronisation sera retentée automatiquement." : "");
            renderProfileDeleteSelect();
            renderMembersDropdown();
            renderSidebarLists();
            return;
          }

          document.querySelectorAll(".info-membre").forEach((inp) => {
            delete inp.dataset.synced;
          });
          syncProfileUI();
          renderProfileDeleteSelect();
          renderMembersDropdown();
          renderSidebarLists();
          renderFeed();
          renderActuPreview();
          status.className = "profile-delete-status ok";
          status.textContent = savedLocally
            ? "Pseudo ajouté aux profils et enregistré sur cet appareil."
            : "Pseudo ajouté aux profils, mais impossible de le mémoriser sur cet appareil.";
        } finally {
          profileSaveInProgress = false;
          if (profileSaveButton) profileSaveButton.disabled = false;
        }
      };

      document.getElementById("btn-save-profile").onclick = applyProfileName;
      document.getElementById("profile-name-input").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyProfileName();
        }
      });

      document.getElementById("btn-open-my-page").onclick = () => {
        openMemberPageFromInfo(state.profileName || "Membre", "");
      };

      document.getElementById("btn-close-member-page").onclick = () => {
        state.activeMemberPage = null;
        renderMemberPage();
      };

      document.getElementById("btn-profile-delete-post").onclick = () => {
        const select = document.getElementById("profile-delete-select");
        if (select && select.value) void deletePostById(select.value);
      };

      document.getElementById("btn-profile-delete-all").onclick = () => {
        void deleteAllPostsDefinitively();
      };

      document.getElementById("btn-profile-delete-member").onclick = () => {
        const select = document.getElementById("profile-member-delete-select");
        if (select && select.value) void deleteMemberByUsername(select.value);
      };

      document.getElementById("btn-dd-members").onclick = (e) => {
        e.stopPropagation();
        setMembersDropdownOpen(!state.membersDropdownOpen);
      };

      document.getElementById("btn-members-all").onclick = (e) => {
        e.stopPropagation();
        state.members = new Set(getAllMembers());
        renderMembersDropdown();
        renderSidebarLists();
        renderFeed();
      };

      document.getElementById("btn-members-clear").onclick = (e) => {
        e.stopPropagation();
        state.members.clear();
        renderMembersDropdown();
        renderSidebarLists();
        renderFeed();
      };

      document.addEventListener("click", (e) => {
        const ddWrap = document.getElementById("dd-members");
        if (state.membersDropdownOpen && ddWrap && !ddWrap.contains(e.target)) {
          setMembersDropdownOpen(false);
        }
      });

      const dateInput = document.getElementById("a-date");
      dateInput.value = getLocalToday();
      renderDraftTagPicker();
      renderActuPreview();

      const MAX_GALLERY_PHOTOS = 6;
      const coverInput = document.getElementById("a-cover");
      const clearCoverBtn = document.getElementById("btn-clear-cover");
      const coverLabel = document.getElementById("a-cover-label");
      const attachmentInput = document.getElementById("a-attachment");
      const galleryInput = document.getElementById("a-gallery");
      const galleryLabel = document.getElementById("a-gallery-label");
      const clearGalleryBtn = document.getElementById("btn-clear-gallery");
      const clearAttachmentBtn = document.getElementById("btn-clear-attachment");
      const attachmentLabel = document.getElementById("a-attachment-label");
      const fb = document.getElementById("a-feedback");

      coverInput.addEventListener("change", async (e) => {
        const f = e.target.files && e.target.files[0] ? e.target.files[0] : null;
        if (f && !f.type.startsWith("image/")) { coverInput.value = ""; return; }
        if (f && f.size > MAX_COVER_FILE_BYTES) { coverInput.value = ""; fb.className = "create-feedback err"; fb.textContent = "La photo doit faire moins de 3 Mo."; return; }
        state.draftCoverFile = f;
        if (f) {
          draftCoverDataUrl = await compressImageFile(f);
          if (!draftCoverDataUrl) draftCoverDataUrl = await readFileAsDataUrl(f, MAX_COVER_FILE_BYTES);
          const originalKo = Math.max(1, Math.round(f.size / 1024));
          const compressedKo = Math.max(1, Math.round((draftCoverDataUrl.length * 0.75) / 1024));
          coverLabel.textContent = compressedKo < originalKo
            ? `${f.name} — compressée : ${originalKo} Ko → ${compressedKo} Ko`
            : f.name;
        } else {
          draftCoverDataUrl = "";
          coverLabel.textContent = "Aucune photo sélectionnée";
        }
        clearCoverBtn.hidden = !f;
        renderActuPreview();
      });
      clearCoverBtn.addEventListener("click", () => { coverInput.value = ""; state.draftCoverFile = null; draftCoverDataUrl = ""; coverLabel.textContent = "Aucune photo sélectionnée"; clearCoverBtn.hidden = true; renderActuPreview(); });

      let editAttachmentKept = false;
      const clearDraftAttachment = () => {
        attachmentInput.value = "";
        state.draftAttachmentFile = null;
        draftAttachmentDataUrl = "";
        attachmentLabel.textContent = "Aucun fichier sélectionné";
        clearAttachmentBtn.hidden = true;
        if (state.editingPostId) editAttachmentKept = false;
      };

      const setEditModeUi = (post) => {
        const publishBtn = document.getElementById("btn-publish-actu");
        const cancelButton = document.getElementById("btn-cancel-edit");
        if (state.editingPostId && post) {
          publishBtn.textContent = "Enregistrer les modifications";
          cancelButton.hidden = false;
          fb.className = "create-feedback";
          fb.textContent = `Modification de « ${post.titre || post.sujet || "annonce"} » : change les champs puis enregistre.`;
        } else {
          publishBtn.textContent = "Publier l'annonce";
          cancelButton.hidden = true;
        }
      };

      const clearComposerFields = () => {
        document.getElementById("a-titre").value = "";
        document.getElementById("a-sujet").value = "";
        document.getElementById("a-texte").value = "";
        const eventDateInput = document.getElementById("a-event-date");
        if (eventDateInput) eventDateInput.value = "";
        coverInput.value = "";
        state.draftCoverFile = null;
        draftCoverDataUrl = "";
        coverLabel.textContent = "Aucune photo sélectionnée";
        clearCoverBtn.hidden = true;
        clearDraftGalleryPhotos();
        clearDraftAttachment();
        state.draftTags.clear();
        renderDraftTagPicker();
        renderActuPreview();
      };

      const clearDraftGalleryPhotos = () => {
        state.draftGalleryPhotos = [];
        if (galleryInput) galleryInput.value = "";
        if (galleryLabel) galleryLabel.textContent = "Aucune photo ajoutée";
        if (clearGalleryBtn) clearGalleryBtn.hidden = true;
      };

      const updateGalleryLabel = () => {
        const count = state.draftGalleryPhotos.length;
        if (galleryLabel) galleryLabel.textContent = count ? `${count} photo(s) ajoutée(s)` : "Aucune photo ajoutée";
        if (clearGalleryBtn) clearGalleryBtn.hidden = !count;
      };

      if (galleryInput) {
        galleryInput.addEventListener("change", async (e) => {
          const files = Array.from(e.target.files || []);
          if (!files.length) { renderActuPreview(); return; }
          const room = MAX_GALLERY_PHOTOS - state.draftGalleryPhotos.length;
          const picked = files.slice(0, Math.max(0, room));
          let skipped = files.length - picked.length;
          for (const file of picked) {
            if (!file.type.startsWith("image/") || file.size > MAX_COVER_FILE_BYTES) { skipped += 1; continue; }
            const dataUrl = await compressImageFile(file, 1280, 0.8);
            if (dataUrl) state.draftGalleryPhotos.push(dataUrl);
            else skipped += 1;
          }
          galleryInput.value = "";
          updateGalleryLabel();
          if (skipped) {
            fb.className = "create-feedback err";
            fb.textContent = `${skipped} photo(s) ignorée(s) : format invalide, plus de 3 Mo ou limite de 6 photos atteinte.`;
          } else if (fb.className.includes("err")) {
            fb.textContent = "";
            fb.className = "create-feedback";
          }
          renderActuPreview();
        });
        clearGalleryBtn.addEventListener("click", () => {
          clearDraftGalleryPhotos();
          renderActuPreview();
        });
      }

      const startEditPost = (postId) => {
        const post = POSTS.find((item) => String(item.id) === String(postId));
        if (!post) return;
        if (!isAdminMembre() && !canDeviceEditPost(post)) return;
        state.editingPostId = post.id;
        editAttachmentKept = Boolean(post.fichier && post.fichier.dataUrl);
        document.getElementById("a-membre").value = post.membre || state.profileName || "";
        document.getElementById("a-date").value = post.date || getLocalToday();
        document.getElementById("a-titre").value = post.titre || "";
        document.getElementById("a-sujet").value = post.sujet || "";
        document.getElementById("a-texte").value = post.texte || "";
        const eventDateInput = document.getElementById("a-event-date");
        if (eventDateInput) eventDateInput.value = typeof post.eventDate === "string" ? post.eventDate : "";
        state.draftTags = new Set((Array.isArray(post.tags) ? post.tags : []).map((t) => String(t)));
        state.draftGalleryPhotos = Array.isArray(post.photos)
          ? post.photos.filter((src) => typeof src === "string" && src.startsWith("data:image"))
          : [];
        updateGalleryLabel();
        if (galleryInput) galleryInput.value = "";
        state.draftCoverFile = null;
        draftCoverDataUrl = post.coverImage || "";
        coverInput.value = "";
        coverLabel.textContent = post.coverImage ? "Photo actuelle conservée" : "Aucune photo sélectionnée";
        clearCoverBtn.hidden = true;
        if (post.fichier && post.fichier.dataUrl) {
          state.draftAttachmentFile = {
            name: post.fichier.nom || "fichier",
            size: post.fichier.taille || 0,
            type: post.fichier.type || "application/octet-stream"
          };
          draftAttachmentDataUrl = post.fichier.dataUrl;
          attachmentLabel.textContent = post.fichier.nom || "Fichier conservé";
          clearAttachmentBtn.hidden = false;
        } else {
          clearDraftAttachment();
        }
        renderDraftTagPicker();
        renderActuPreview();
        setEditModeUi(post);
        setCreateAnnonceOpen(true);
        document.getElementById("a-titre").focus();
      };
      startEditPostRef = startEditPost;

      document.getElementById("btn-cancel-edit").onclick = () => {
        state.editingPostId = null;
        setEditModeUi(null);
        clearComposerFields();
        fb.className = "create-feedback";
        fb.textContent = "";
      };
      attachmentInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0] ? e.target.files[0] : null;
        if (!file) {
          clearDraftAttachment();
          renderActuPreview();
          return;
        }
        if (file.size > MAX_PERSIST_FILE_BYTES) {
          clearDraftAttachment();
          fb.className = "create-feedback err";
          fb.textContent = "Le fichier joint doit faire moins de 1,5 Mo.";
          renderActuPreview();
          return;
        }
        state.draftAttachmentFile = file;
        draftAttachmentDataUrl = await readFileAsDataUrl(file);
        if (!draftAttachmentDataUrl) {
          clearDraftAttachment();
          fb.className = "create-feedback err";
          fb.textContent = "Impossible de lire le fichier joint. Choisis un autre fichier.";
          renderActuPreview();
          return;
        }
        attachmentLabel.textContent = file.name;
        clearAttachmentBtn.hidden = false;
        renderActuPreview();
      });
      clearAttachmentBtn.addEventListener("click", () => {
        clearDraftAttachment();
        renderActuPreview();
      });

      ["a-membre", "a-date", "a-titre", "a-sujet", "a-texte"].forEach((id) => {
        document.getElementById(id).addEventListener("input", renderActuPreview);
        document.getElementById(id).addEventListener("change", renderActuPreview);
      });

      document.getElementById("btn-clear-draft").onclick = async () => {
        state.editingPostId = null;
        editAttachmentKept = false;
        setEditModeUi(null);
        document.getElementById("a-membre").value = state.profileName || "";
        document.getElementById("a-titre").value = "";
        document.getElementById("a-sujet").value = "";
        document.getElementById("a-texte").value = "";
        const eventDateInput = document.getElementById("a-event-date");
        if (eventDateInput) eventDateInput.value = "";
        dateInput.value = getLocalToday();
        coverInput.value = "";
        state.draftCoverFile = null;
        draftCoverDataUrl = "";
        coverLabel.textContent = "Aucune photo sélectionnée";
        clearCoverBtn.hidden = true;
        clearDraftGalleryPhotos();
        clearDraftAttachment();
        state.draftTags.clear();
        fb.textContent = "";
        fb.className = "create-feedback";
        renderDraftTagPicker();
        renderActuPreview();
      };

      const newTagInput = document.getElementById("a-new-tag");
      const addCustomTag = () => {
        const clean = normalizeTag(newTagInput.value);
        if (!clean) return;
        if (state.deletedTags.delete(clean)) {
          try { localStorage.setItem(DELETED_TAGS_KEY, JSON.stringify([...state.deletedTags])); } catch (_) {}
        }
        state.customTagPool.add(clean);
        try { localStorage.setItem(CUSTOM_TAG_POOL_KEY, JSON.stringify([...state.customTagPool])); } catch (_) {}
        if (!state.draftTags.has(clean) && state.draftTags.size < 5) {
          state.draftTags.add(clean);
        }
        newTagInput.value = "";
        renderDraftTagPicker();
        renderTagsBar();
        renderActuPreview();
      };

      document.getElementById("btn-add-tag").onclick = addCustomTag;
      newTagInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          addCustomTag();
        }
      });

      document.getElementById("btn-pool-delete-mode").onclick = () => {
        setPoolDeletionMode(!state.poolDeletionMode);
      };

      const helpPanel = document.getElementById("annonce-help-panel");
      const appShell = document.querySelector(".app-shell");
      const closeAnnonceHelp = () => {
        helpPanel.classList.remove("open");
        appShell.classList.remove("help-page-only");
        document.getElementById("btn-annonce-help").setAttribute("aria-expanded", "false");
      };
      document.getElementById("btn-annonce-help").onclick = () => {
        closeAdminHelp();
        helpPanel.classList.add("open");
        appShell.classList.add("help-page-only");
        document.getElementById("btn-annonce-help").setAttribute("aria-expanded", "true");
        window.scrollTo({ top: 0, behavior: "instant" });
      };
      document.getElementById("btn-close-annonce-help").onclick = closeAnnonceHelp;

      const adminHelpPanel = document.getElementById("admin-help-panel");
      const closeAdminHelp = () => {
        if (!adminHelpPanel) return;
        adminHelpPanel.classList.remove("open");
        appShell.classList.remove("help-page-only");
        document.getElementById("btn-admin-help").setAttribute("aria-expanded", "false");
      };
      document.getElementById("btn-admin-help").onclick = () => {
        closeAnnonceHelp();
        adminHelpPanel.classList.add("open");
        appShell.classList.add("help-page-only");
        document.getElementById("btn-admin-help").setAttribute("aria-expanded", "true");
        window.scrollTo({ top: 0, behavior: "instant" });
      };
      document.getElementById("btn-close-admin-help").onclick = closeAdminHelp;

      const aiPanel = document.getElementById("ai-assist-panel");
      const aiTopicInput = document.getElementById("ai-topic");
      const aiKeyInput = document.getElementById("ai-api-key");
      const aiStatus = document.getElementById("ai-status");
      const aiGenerateButton = document.getElementById("btn-ai-generate");
      const closeAiAssist = () => {
        if (!aiPanel) return;
        aiPanel.classList.remove("open");
        appShell.classList.remove("help-page-only");
        document.getElementById("btn-ai-assist").setAttribute("aria-expanded", "false");
      };
      document.getElementById("btn-ai-assist").onclick = () => {
        closeAnnonceHelp();
        closeAdminHelp();
        aiPanel.classList.add("open");
        appShell.classList.add("help-page-only");
        document.getElementById("btn-ai-assist").setAttribute("aria-expanded", "true");
        window.scrollTo({ top: 0, behavior: "instant" });
      };
      document.getElementById("btn-close-ai-assist").onclick = closeAiAssist;

      const GEMINI_KEY_STORAGE = "crof_gemini_api_key";
      const sanitizeAiKey = (value) => String(value || "").replace(/[\s"']+/g, "");
      const extractGeminiKey = (raw) => {
        const clean = sanitizeAiKey(raw);
        const exact = clean.match(/AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/);
        if (exact) return exact[0];
        const aq = clean.match(/AQ\.Ab[0-9A-Za-z_.-]+/);
        if (aq) return aq[0].length > 53 ? aq[0].slice(0, 53) : aq[0];
        const loose = clean.match(/AIza[0-9A-Za-z_-]{35}/);
        return loose ? loose[0] : clean;
      };
      const aiKeyStatus = document.getElementById("ai-key-status");
      const btnAiKeyTest = document.getElementById("btn-ai-key-test");
      const btnAiKeyClear = document.getElementById("btn-ai-key-clear");
      const aiProvider = () => "gemini";
      const AI_STATUS_CLEAR_MS = 5000;
      const autoClearStatus = (el, kind, message) => {
        el.className = kind ? `create-feedback ${kind}` : "field-hint";
        el.textContent = message;
        if (el._clearTimer) clearTimeout(el._clearTimer);
        el._clearTimer = null;
        if (kind) {
          el._clearTimer = setTimeout(() => {
            if (el.textContent === message) {
              el.className = "field-hint";
              el.textContent = "";
            }
          }, AI_STATUS_CLEAR_MS);
        }
      };
      const renderAiKeyStatus = () => {
        if (!aiKeyStatus) return;
        const saved = String(aiKeyInput?.value || "").trim();
        aiKeyStatus.textContent = saved
          ? "\u2705 Cl\u00e9 Gemini enregistr\u00e9e sur cet appareil"
          : "\u26a0\ufe0f Aucune cl\u00e9 : la r\u00e9daction utilise le moteur local simple";
      };
      const loadAiKeyForProvider = () => {
        if (!aiKeyInput) return;
        try { aiKeyInput.value = localStorage.getItem(GEMINI_KEY_STORAGE) || ""; } catch (_) {}
        aiKeyInput.placeholder = "Cl\u00e9 API Gemini (optionnel)";
        renderAiKeyStatus();
      };
      if (aiKeyInput) {
        loadAiKeyForProvider();
        aiKeyInput.addEventListener("change", () => {
          try { localStorage.setItem(GEMINI_KEY_STORAGE, sanitizeAiKey(aiKeyInput.value)); } catch (_) {}
          renderAiKeyStatus();
        });
        aiKeyInput.addEventListener("paste", (event) => {
          const pasted = sanitizeAiKey(String(event.clipboardData?.getData("text") || ""));
          if (!pasted) return;
          event.preventDefault();
          aiKeyInput.value = extractGeminiKey(pasted);
          try { localStorage.setItem(GEMINI_KEY_STORAGE, aiKeyInput.value); } catch (_) {}
          renderAiKeyStatus();
        });
        aiKeyInput.addEventListener("input", renderAiKeyStatus);
        renderAiKeyStatus();
      }
      if (btnAiKeyTest) {
        btnAiKeyTest.addEventListener("click", async () => {
          const key = extractGeminiKey(aiKeyInput?.value);
          if (!key) {
            autoClearStatus(aiKeyStatus, "err", "\u26a0\ufe0f Collez d\u2019abord votre cl\u00e9 dans le champ ci-dessus.");
            return;
          }
          if (key.length < 20) {
            autoClearStatus(aiKeyStatus, "err", `\u274c La cl\u00e9 coll\u00e9e para\u00eet tronqu\u00e9e (${key.length} caract\u00e8res) : utilisez le bouton Copier dans API Keys et recollez-la enti\u00e8rement.`);
            return;
          }
          if (!/^AIza/.test(key) && !/^AQ\.Ab/.test(key)) {
            autoClearStatus(aiKeyStatus, "err", `\u274c Ce texte (${key.slice(0, 6)}\u2026${key.slice(-4)}, ${key.length} caract\u00e8res) n\u2019est pas une cl\u00e9 Gemini : elle doit commencer par \u00ab AIza \u00bb (ancien format) ou \u00ab AQ.Ab \u00bb (nouveau format Google). Effacez le champ avec \u00ab Effacer \u00bb, puis recopiez la cl\u00e9 depuis aistudio.google.com/apikey avec le bouton Copier.`);
            return;
          }
          btnAiKeyTest.disabled = true;
          autoClearStatus(aiKeyStatus, "", `Test de la cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} aupr\u00e8s de Gemini\u2026`);
          let listedCount = 0;
          try {
              const geminiIds = await geminiModelList(key);
              listedCount = geminiIds.length;
              if (!geminiIds.length) throw new Error("HTTP 403 : aucun mod\u00e8le accessible");
              const geminiProbe = [
                { role: "user", content: "R\u00e9ponds uniquement avec cet objet JSON : {\"ok\": true}" }
              ];
              let geminiSavedModel = "";
              try { geminiSavedModel = String(localStorage.getItem(GEMINI_MODEL_STORAGE) || ""); } catch (_) {}
              let geminiCandidates = pickGeminiModelCandidates(geminiIds).slice(0, 6);
              if (geminiSavedModel && geminiIds.includes(geminiSavedModel)) geminiCandidates = [geminiSavedModel, ...geminiCandidates.filter((model) => model !== geminiSavedModel)].slice(0, 6);
              let geminiTested = "";
              try {
                geminiTested = await raceGeminiAttempts(geminiCandidates.map((model) => (signal) => geminiChatJson(key, geminiProbe, 0, 64, model, GEMINI_PROBE_TIMEOUT_MS, signal).then(() => model)), GEMINI_PROBE_HEDGE_MS);
              } catch (aggregateError) {
                const probeErrors = geminiRaceErrorList(aggregateError);
                const probeFatal = probeErrors.find((probeError) => /API key not valid/i.test(String(probeError?.message)));
                if (probeFatal) throw probeFatal;
                throw probeErrors.find((probeError) => !/HTTP 404|not found/i.test(String(probeError?.message))) || probeErrors[0] || new Error("HTTP 403 : g\u00e9n\u00e9ration refus\u00e9e");
              }
              try { localStorage.setItem(GEMINI_MODEL_STORAGE, geminiTested); localStorage.setItem(GEMINI_KEY_STORAGE, key); } catch (_) {}
              autoClearStatus(aiKeyStatus, "ok", `\u2705 Cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} valide : g\u00e9n\u00e9ration test\u00e9e avec \u00ab ${geminiTested} \u00bb (${listedCount} mod\u00e8le(s) list\u00e9(s)). Enregistr\u00e9e sur cet appareil.`);
          } catch (error) {
            const rawText = String(error?.message || error);
            const reason = aiFriendlyError(rawText);
            if (/HTTP 429/.test(rawText)) {
              try { localStorage.setItem(GEMINI_KEY_STORAGE, key); } catch (_) {}
              autoClearStatus(aiKeyStatus, "ok", /limit: 0/i.test(rawText)
                ? `⚠️ Clé ${key.slice(0, 6)}…${key.slice(-4)} acceptée par Google MAIS aucun quota gratuit n’est activé sur ce projet (limit: 0, problème connu avec les nouvelles clés AQ) : essayez de créer la clé depuis une autre adresse Google, ou liez un compte de facturation. Clé enregistrée sur cet appareil.`
                : `✅ Clé ${key.slice(0, 6)}…${key.slice(-4)} acceptée par Google : quota momentanément atteint (plan gratuit). Attendez une minute puis lancez votre génération, elle fonctionnera. Clé enregistrée sur cet appareil.`);
            } else if (/API key not valid/i.test(rawText)) {
              autoClearStatus(aiKeyStatus, "err", `\u274c Test \u00e9chou\u00e9 avec la cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} : ${reason}. Si vous venez de cr\u00e9er une nouvelle cl\u00e9, ce champ contenait s\u00fbrement encore l\u2019ancienne : cliquez \u00ab Effacer \u00bb, collez la nouvelle cl\u00e9 puis re-testez.`);
            } else {
              autoClearStatus(aiKeyStatus, "err", `\u274c Test \u00e9chou\u00e9 avec la cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} : ${reason}. R\u00e9essayez dans quelques instants, ou cliquez \u00ab Effacer \u00bb puis recollez la cl\u00e9 depuis aistudio.google.com/apikey.`);
            }
          }
          btnAiKeyTest.disabled = false;
        });
      }
      if (btnAiKeyClear) {
        btnAiKeyClear.onclick = () => {
          if (aiKeyInput) aiKeyInput.value = "";
          try { localStorage.removeItem(GEMINI_KEY_STORAGE); localStorage.removeItem(GEMINI_MODEL_STORAGE); } catch (_) {}
          if (aiKeyStatus) {
            aiKeyStatus.className = "field-hint";
            aiKeyStatus.textContent = "Champ et ancienne cl\u00e9 effac\u00e9s : collez la nouvelle cl\u00e9 (Ctrl+V) puis cliquez \u00ab Tester la cl\u00e9 \u00bb.";
          }
        };
      }

      const setAiStatus = (message, kind = "") => {
        if (!aiStatus) return;
        autoClearStatus(aiStatus, kind, message);
      };

      const AI_INSTRUCTION_RE = /^(?:s['\u2019]il\s+te\s+pla[\u00eei]t[,]?\s*)?(?:tu\s+peux\s+|peux-tu\s+|j['\u2019]aimer(?:ais)?\s+(?:que\s+tu\s+)?)?(?:[\u00e9e]cri(?:s|re|t)|r[\u00e9e]dig\w*|fais|faire|cr[\u00e9e]e\w*|g[\u00e9e]n[\u00e8e]r\w*|donn\w+|produis\w*|pr[\u00e9e]par\w*|annonc\w+|publi\w+)\s+(?:moi\s+|nous\s+|lui\s+)?(?:un|une|du|de\s+la|des|le|la|les|l['\u2019])?\s*(?:bel{1,2}e?\s+|beau\s+|super\s+|inspirant\w*\s+|int[\u00e9e]ressant\w*\s+|court\w*\s+|long\w*\s+|petit\w*\s+|simple\s+|sympa\w*\s+|nouvel?\w*\s+)?(?:article|annonce|texte|post|actualit\w*|news|communiqu\w*)\s*(?:(?:inspirant\w*|int[\u00e9e]ressant\w*|court\w*|long\w*|simple\s*|sympa\w*|bel{1,2}e?\s*|beau\s*|super\s*|petit\w*|nouvel?\w*)\s*)?(?:de\s+blog\s*)?(?:sur|au\s+sujet\s+de|concernant|de|d['\u2019]|pour|\u00e0\s+propos\s+de)?\s*[:;,\-\u2013]?\s*/i;

      const aiSentenceKey = (text) => normalizeSearch(text).replace(/[^a-z0-9]+/g, " ").trim();

      function extractAiSubject(topic) {
        const text = String(topic || "").replace(/\s+/g, " ").trim();
        const stripped = text.replace(AI_INSTRUCTION_RE, "").trim() || text;
        return aiCleanStyleDirectives(stripped) || stripped;
      }

      const aiCleanStyleDirectives = (text) => {
        let out = String(text || "");
        out = out.replace(/\b(?:vulgaris[\p{L}\p{M}]*|simplifi[\p{L}\p{M}]*|vulgarisation|d\u00e9taill[\p{L}\p{M}]*|accessibl[\p{L}\p{M}]*|p\u00e9dagogiqu[\p{L}\p{M}]*)(?:\s+(?:mais|et|ou|puis)\s+(?:en\s+)?(?:[\p{L}\p{M}]+\s+)?[\p{L}\p{M}]+)?(?:\s+(?:aux|pour)\s+(?:d\u00e9butants?|jeunes?|tous|grands?))?/giu, "");
        out = out.replace(/^(?:sur|concernant)\s+/i, "");
        out = out.replace(/\b(?:la\s+)?(?:fa\u00e7on|mani\u00e8re)\s+dont\b/gi, "comment");
        return out.replace(/\s+/g, " ").replace(/\s+([,;:.!?])/g, "$1").trim();
      };

      const aiBalanceParens = (text) => {
        let out = String(text || "");
        const opens = (out.match(/\(/g) || []).length;
        const closes = (out.match(/\)/g) || []).length;
        if (opens > closes) out = out.replace(/\(+\s*$/, "").trim();
        else if (closes > opens) out = out.replace(/^\s*\)+/, "").trim();
        return out;
      };

      function splitAiSegments(text) {
        const parts = [];
        let current = "";
        let depth = 0;
        const chars = [...String(text || "")];
        for (let i = 0; i < chars.length; i += 1) {
          const ch = chars[i];
          if (ch === "(" || ch === "[") depth += 1;
          else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
          const isSeparator = depth === 0 && (ch === ":" || ch === ";" || ch === ",");
          const isDash = depth === 0 && (ch === "\u2014" || ch === "-") && (i === 0 || /\s/.test(chars[i - 1] || ""));
          if (isSeparator || isDash) {
            if (current.trim()) parts.push(current);
            current = "";
            continue;
          }
          current += ch;
        }
        if (current.trim()) parts.push(current);
        return parts;
      }

      const aiStripQuotes = (text) => String(text || "").replace(/^[\s'\u2019"\u00ab\u00bb\u201c\u201d(-]+/, "").replace(/[\s'\u2019"\u00ab\u00bb\u201c\u201d]+$/, "").trim();

      const AI_VOWEL_RE = /^[a\u00e0\u00e2e\u00e9\u00e8\u00ea\u00ebi\u00ee\u00efo\u00f4u\u00f9\u00fb\u0153]/i;

      const aiDe = (phrase) => {
        const p = String(phrase || "").trim();
        const lower = p.toLowerCase();
        if (/^les\b/.test(lower)) return `des ${p.slice(4).trim()}`;
        if (/^le\b/.test(lower)) return `du ${p.slice(3).trim()}`;
        if (/^la\b/.test(lower)) return `de la ${p.slice(3).trim()}`;
        if (/^l['\u2019]/.test(lower)) return `de l\u2019${p.slice(2).trim()}`;
        if (/^(un\b|une\b|du\b|des\b)/.test(lower)) return `de ${p}`;
        if (AI_VOWEL_RE.test(p)) return `d\u2019${p}`;
        return `de ${p}`;
      };

      const aiIsQuestion = (phrase) => /^(comment|pourquoi|quand|quel\w*|est-ce|ce\s+que)/i.test(String(phrase || "").trim());

      function splitAiAspects(subject) {
        const parts = splitAiSegments(subject)
          .map((p) => aiBalanceParens(aiStripQuotes(p.replace(AI_INSTRUCTION_RE, ""))))
          .map((p) => aiCleanStyleDirectives(p))
          .filter((p) => p.length >= 8);
        const aspects = [];
        const seenWordSets = [];
        for (const part of parts) {
          const words = new Set(normalizeSearch(part).split(/\s+/).filter((w) => w.length >= 4 && !AI_IMAGE_STOPWORDS.has(w)));
          if (!words.size) continue;
          const duplicate = seenWordSets.some((existing) => {
            let overlap = 0;
            for (const w of words) if (existing.has(w)) overlap += 1;
            return overlap >= 2 && overlap >= Math.ceil(words.size * 0.6);
          });
          if (duplicate) continue;
          seenWordSets.push(words);
          aspects.push(part);
        }
        return aspects;
      }

      function aiCategoryParagraph(subject) {
        const s = normalizeSearch(subject);
        if (/compet|concour|match|tournoi/.test(s)) return "L\u2019\u00e9ch\u00e9ance comp\u00e9titive approche : entra\u00eenements r\u00e9guliers, mise au point des robots et r\u00e9p\u00e9titions seront au programme des prochaines s\u00e9ances pour aborder l\u2019\u00e9v\u00e9nement sereinement.";
        if (/ia|intelligence|artifici|algorith|machine/.test(s)) return "C\u00f4t\u00e9 intelligence artificielle, chacun avance \u00e0 son rythme : les plus avanc\u00e9s partagent leurs astuces, les nouveaux apprennent, et les r\u00e9sultats se voient s\u00e9ance apr\u00e8s s\u00e9ance.";
        if (/atelier|soudure|imprimante|impression|fabrication|chassis|capteur|programm/.test(s)) return "C\u00f4t\u00e9 atelier, chaque s\u00e9ance permet d\u2019avancer concr\u00e8tement : tests, ajustements et partage d\u2019astuces entre membres rythment la vie du local.";
        if (/reunion|assemblee|bureau|inscription|calendrier|planning/.test(s)) return "Les informations pratiques seront pr\u00e9cis\u00e9es au fil des jours : gardez un \u0153il sur les prochaines annonces du club pour ne rien manquer.";
        return "Les prochaines s\u00e9ances seront l\u2019occasion d\u2019approfondir le sujet : chacun est invit\u00e9 \u00e0 apporter ses id\u00e9es, ses questions et sa bonne humeur au local.";
      }

      function aiStepsParagraph(subject) {
        const s = normalizeSearch(subject);
        if (!/etape|fabrication|construc|realis|montage|projet|prototype|imprim/.test(s)) return "";
        return "Concr\u00e8tement, tout part d\u2019une id\u00e9e croqu\u00e9e sur le coin d\u2019une table : choix des composants, conception, impression et usinage des pi\u00e8ces, c\u00e2blage, puis premiers essais. Entre chaque \u00e9tape, on teste, on d\u00e9monte, on recommence \u2014 c\u2019est l\u00e0 que les progr\u00e8s se jouent vraiment.";
      }

      function aiTipsList(subject) {
        const s = normalizeSearch(subject);
        if (/compet|concour|match|tournoi/.test(s)) return [
          "Bloquer des cr\u00e9neaux courts de mise au point plut\u00f4t qu\u2019une longue s\u00e9ance non structur\u00e9e.",
          "Pr\u00e9parer un jeu de pi\u00e8ces et d\u2019outils de rechange pour les r\u00e9parations de derni\u00e8re minute.",
          "R\u00e9p\u00e9ter le parcours complet en conditions r\u00e9elles, chronom\u00e8tre en main."
        ];
        if (/ia|intelligence|artifici|program|algorith|code|informat/.test(s)) return [
          "Versionner le code apr\u00e8s chaque modification pour pouvoir revenir en arri\u00e8re.",
          "Tester chaque nouvelle fonction seule sur un petit sc\u00e9nario avant de tout int\u00e9grer.",
          "Lire les messages d\u2019erreur en entier : ils indiquent presque toujours o\u00f9 chercher."
        ];
        if (/capteur|soudure|imprimante|impression|fabrication|chassis|montage|electro|mecan/.test(s)) return [
          "V\u00e9rifier chaque connexion et soudure avant de mettre le robot sous tension.",
          "Tester les capteurs un par un avec un affichage s\u00e9rie avant de tout brancher.",
          "Noter les r\u00e9glages de chaque essai pour comparer les r\u00e9sultats d\u2019une s\u00e9ance \u00e0 l\u2019autre."
        ];
        return [
          "Commencer par un cahier des charges simple et le faire valider par l\u2019\u00e9quipe.",
          "Prototyper une partie \u00e0 la fois pour isoler les probl\u00e8mes plus vite.",
          "Documenter les branchements et les r\u00e9glages au fur et \u00e0 mesure."
        ];
      }

      function aiGearList(subject) {
        const s = normalizeSearch(subject);
        if (/compet|concour|match|tournoi/.test(s)) return [
          "Une bo\u00eete de rechange : visserie M3, roues, batterie charg\u00e9e et chargeur.",
          "Un ordinateur portable avec l\u2019IDE du robot et le c\u00e2ble de programmation.",
          "Un chronom\u00e8tre et un carnet pour noter le temps de chaque essai."
        ];
        if (/ia|intelligence|artifici|program|algorith|code|informat/.test(s)) return [
          "Un Arduino Uno ou un ESP32 pour les tests rapides sur table.",
          "Un ordinateur avec l\u2019environnement de d\u00e9veloppement et Git install\u00e9s.",
          "Une cam\u00e9ra ou un module de vision si le sujet en d\u00e9pend."
        ];
        if (/capteur|soudure|imprimante|impression|fabrication|chassis|montage|electro|mecan/.test(s)) return [
          "Un multim\u00e8tre et un fer \u00e0 souder avec \u00e9tain et pompe \u00e0 dessouder.",
          "Un jeu de fils Dupont, des r\u00e9sistances courantes et une breadboard.",
          "Les capteurs du sujet (par exemple HC-SR04, MPU-6050 ou suiveur de ligne)."
        ];
        return [
          "Le mat\u00e9riel de base du local : multim\u00e8tre, fer \u00e0 souder, visserie et fils.",
          "Le microcontr\u00f4leur du projet (Arduino, ESP32 ou Raspberry Pi) avec son c\u00e2ble.",
          "Un carnet de mesures pour garder une trace de chaque essai."
        ];
      }

      function draftLocalAnnouncement(topic) {
        const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
        const lcFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
        const cleanTopic = String(topic || "").replace(/\s+/g, " ").trim();
        const subject = extractAiSubject(cleanTopic);
        const aspects = splitAiAspects(subject).map((a) => aiStripQuotes(extractAiSubject(a))).filter(Boolean);
        const mainAspect = aspects[0] || aiStripQuotes(cleanTopic.replace(/[.!?]+$/, ""));
        const secondaryAspects = aspects.slice(1);

        let titleBase = mainAspect.replace(/[.!?]+$/, "");
        if (titleBase.length > 70) titleBase = `${titleBase.slice(0, 67).replace(/\s+\S*$/, "").trim()}\u2026`;
        const titre = capFirst(titleBase);

        let sujetBase;
        if (aiIsQuestion(mainAspect)) {
          sujetBase = capFirst(mainAspect);
        } else if (secondaryAspects[0] && !aiIsQuestion(secondaryAspects[0])) {
          sujetBase = `${capFirst(mainAspect)} : ${lcFirst(secondaryAspects[0])}`;
        } else if (secondaryAspects[0]) {
          sujetBase = `${capFirst(mainAspect)} : une question au c\u0153ur des s\u00e9ances`;
        } else {
          sujetBase = `Le club revient sur un sujet de fond : ${mainAspect}`;
        }
        const sujet = `${sujetBase.replace(/\s+/g, " ").replace(/[.!?]*$/, "").trim()}.`.slice(0, 150);

        const paragraphs = [];
        const usedKeys = new Set(cleanTopic.split(/(?<=[.!?])\s+/).map((s) => aiSentenceKey(s)).filter(Boolean));
        const pushParagraph = (text) => {
          const key = aiSentenceKey(text);
          if (!key || usedKeys.has(key)) return false;
          usedKeys.add(key);
          paragraphs.push(text);
          return true;
        };
        const openerHash = [...aiSentenceKey(subject)].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
        const openers = aiIsQuestion(mainAspect) ? [
          `Une grande question revient au local en ce moment : **${lcFirst(mainAspect)}**. Les s\u00e9ances tentent d\u2019y r\u00e9pondre, essai apr\u00e8s essai.`,
          `Le club s\u2019attaque cette semaine \u00e0 une question de taille : **${lcFirst(mainAspect)}**. Autant dire que les d\u00e9bats sont anim\u00e9s autour de l\u2019\u00e9tabli.`
        ] : [
          `Cette semaine, le club met en avant un th\u00e8me de fond : **${mainAspect}**. Les discussions et les s\u00e9ances s\u2019en nourrissent.`,
          `Au CROF, un sujet occupe l\u2019actualit\u00e9 de la p\u00e9riode : **${mainAspect}**. Entre deux s\u00e9ances, il revient sans arr\u00eat sur l\u2019\u00e9tabli.`,
          `Nouvelle page dans la vie du club : **${mainAspect}** passe au centre des ateliers et des \u00e9changes.`
        ];
        pushParagraph(openers[openerHash % openers.length]);
        if (secondaryAspects[0]) {
          if (aiIsQuestion(secondaryAspects[0])) {
            pushParagraph(`Une question revient souvent au local : ${aiStripQuotes(secondaryAspects[0])}. Les s\u00e9ances servent justement \u00e0 y r\u00e9pondre, essai apr\u00e8s essai.`);
          } else {
            pushParagraph(`${capFirst(secondaryAspects[0])} est au c\u0153ur de cette dynamique : c\u2019est ce qui fait progresser aussi bien les d\u00e9butants que les membres les plus exp\u00e9riment\u00e9s.`);
          }
        }
        if (secondaryAspects[1]) {
          if (aiIsQuestion(secondaryAspects[1])) {
            pushParagraph(`Autre piste de r\u00e9flexion : ${aiStripQuotes(secondaryAspects[1])}. Le meilleur terrain d\u2019exploration reste le local, s\u00e9ance apr\u00e8s s\u00e9ance.`);
          } else {
            pushParagraph(`Au fil des ateliers, tout cela devient naturellement un r\u00e9flexe \u2014 notamment ${aiStripQuotes(secondaryAspects[1])} \u2014 et le meilleur endroit pour le travailler reste le local.`);
          }
        }
        if (!aiIsQuestion(mainAspect) && paragraphs.length < 5) {
          const explainers = [
            `Concr\u00e8tement, c\u2019est un sujet o\u00f9 tout se touche\u00a0: un peu de m\u00e9canique, un peu d\u2019\u00e9lectronique, beaucoup d\u2019essais \u2014 et surtout l\u2019envie de comprendre comment \u00e7a marche.`,
            `Pour bien visualiser le sujet\u00a0: il touche \u00e0 la fois \u00e0 la m\u00e9canique, \u00e0 l\u2019\u00e9lectronique et \u00e0 la programmation. Chacun y trouve son terrain de jeu, d\u00e9butant comme v\u00e9t\u00e9ran du local.`
          ];
          pushParagraph(explainers[openerHash % explainers.length]);
        }
        pushParagraph("## Les r\u00e9flexes qui comptent");
        pushParagraph(aiTipsList(aspects.join(" ") || cleanTopic).map((tip) => `- ${tip}`).join("\n"));
        pushParagraph("## Le mat\u00e9riel impliqu\u00e9");
        pushParagraph(aiGearList(aspects.join(" ") || cleanTopic).map((tip) => `- ${tip}`).join("\n"));
        pushParagraph(aiStepsParagraph(aspects.join(" ") || cleanTopic));
        if (!paragraphs.length) pushParagraph(`Ce qui se passe en r\u00e9sum\u00e9 : ${lcFirst(mainAspect)}. Les prochaines \u00e9tapes seront partag\u00e9es ici au fil des s\u00e9ances, pour ne rien manquer de la vie du club.`);
        pushParagraph(aiCategoryParagraph(aspects.join(" ") || cleanTopic));
        pushParagraph("Envie d\u2019en savoir plus\u00a0? Passez au local aux heures d\u2019ouverture ou parlez-en aux animateurs\u00a0: les nouvelles id\u00e9es sont toujours les bienvenues.");
        const texte = paragraphs.join("\n\n");

        const words = normalizeSearch(subject).split(/\s+/).filter((w) => w.length >= 4);
        const existingTags = [...new Set([...state.customTagPool, ...POSTS.flatMap((p) => p.tags || [])])];
        const picked = existingTags.filter((tag) => words.some((w) => String(tag).toLowerCase().includes(w))).slice(0, 3);
        for (const fallbackTag of ["Club", "Robotique", "Atelier"]) {
          if (picked.length >= 3) break;
          if (!picked.some((x) => String(x).toLowerCase() === fallbackTag.toLowerCase())) picked.push(fallbackTag);
        }
        return { titre, sujet, texte, tags: picked.slice(0, 5) };
      }

      const GEMINI_MODEL_STORAGE = "crof_gemini_model";
      const GEMINI_LIST_TIMEOUT_MS = 30000;
      const GEMINI_CHAT_TIMEOUT_MS = 60000;
      const GEMINI_PROBE_TIMEOUT_MS = 20000;
      const GEMINI_PROBE_HEDGE_MS = 5000;
      let GEMINI_HEDGE_DELAY_MS = 7000;
      const geminiFetch = (url, options, timeoutMs, signal) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const onExternalAbort = () => controller.abort();
        if (signal) {
          if (signal.aborted) onExternalAbort();
          else signal.addEventListener("abort", onExternalAbort);
        }
        return fetch(url, { ...options, signal: controller.signal }).finally(() => {
          clearTimeout(timer);
          if (signal) signal.removeEventListener("abort", onExternalAbort);
        });
      };
      const geminiRaceErrorList = (error) => (Array.isArray(error?.errors) ? error.errors : [error]).filter(Boolean);
      const raceGeminiAttempts = (tasks, hedgeDelayMs) => {
        const controllers = [];
        const timers = [];
        let settled = false;
        const attempts = tasks.map((task, index) => new Promise((resolve, reject) => {
          const start = () => {
            if (settled) return;
            const controller = new AbortController();
            controllers.push(controller);
            task(controller.signal).then((value) => { settled = true; resolve(value); }, reject);
          };
          if (index === 0) { start(); return; }
          const timer = setTimeout(start, hedgeDelayMs * index);
          timers.push(timer);
        }));
        const finish = () => {
          for (const timer of timers) clearTimeout(timer);
          for (const controller of controllers) { try { controller.abort(); } catch (_) {} }
        };
        return Promise.any(attempts).finally(finish);
      };
      const geminiModelList = async (apiKey) => {
        const response = await geminiFetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100", {
          headers: { "x-goog-api-key": apiKey }
        }, GEMINI_LIST_TIMEOUT_MS);
        if (!response.ok) {
          let detail = "";
          try {
            const errPayload = await response.json();
            detail = String(errPayload?.error?.message || "").replace(/\s+/g, " ").trim().slice(0, 140);
          } catch (_) {}
          throw new Error(`HTTP ${response.status}${detail ? ` : ${detail}` : ""}`);
        }
        const payload = await response.json();
        return (payload?.models || [])
          .filter((item) => (item?.supportedGenerationMethods || []).includes("generateContent"))
          .map((item) => String(item?.name || "").replace(/^models\//, ""))
          .filter(Boolean);
      };

      const pickGeminiModelCandidates = (ids) => {
        const usable = (ids || []).filter((id) => /gemini/i.test(id) && !/embedding|aqa|imagen|veo|tts|live|gemini-1\.[05]/i.test(id));
        const preferences = [/^gemini-2\.0-flash(?!-lite)/i, /^gemini-2\.5-flash(?!-lite)/i, /^gemini-flash-latest/i, /^gemini-2\.5-flash-lite/i, /^gemini-.+flash(?!-lite)/i, /^gemini-.+flash/i, /^gemini-.+pro/i];
        const ordered = [];
        for (const pattern of preferences) {
          const hit = usable.find((id) => pattern.test(id));
          if (hit && !ordered.includes(hit)) ordered.push(hit);
        }
        for (const id of usable) {
          if (!ordered.includes(id)) ordered.push(id);
        }
        return ordered;
      };

      const geminiChatJson = async (apiKey, messages, temperature, maxTokens, model, timeoutMs, signal) => {
        const systemText = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
        const contents = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "") }] }));
        const body = {
          contents,
          generationConfig: { temperature, maxOutputTokens: maxTokens, responseMimeType: "application/json" }
        };
        if (/gemini-2\.5|gemini-flash/i.test(model || "")) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
        if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
        const response = await geminiFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || "gemini-2.0-flash")}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify(body)
        }, timeoutMs || GEMINI_CHAT_TIMEOUT_MS, signal);
        if (!response.ok) {
          let detail = "";
          let quotaInfo = "";
          try {
            const errPayload = await response.json();
            detail = String(errPayload?.error?.message || "").replace(/\s+/g, " ").trim().slice(0, 140);
            const quotaId = (errPayload?.error?.details || []).map((d) => String(d?.quotaId || "")).find((q) => q);
            const retryDelay = (errPayload?.error?.details || []).map((d) => String(d?.retryDelay || "")).find((r) => r);
            const detailsText = JSON.stringify(errPayload?.error?.details || []);
            const zeroLimit = /limit: 0(?![.\d])/.test(String(errPayload?.error?.message || "")) || /"limit":\s*"?0"?(?![.\d])/.test(detailsText);
            quotaInfo = [zeroLimit ? "limit=0" : "", quotaId ? `quotaId=${quotaId}` : "", retryDelay ? `retryDelay=${retryDelay}` : ""].filter(Boolean).join(" ");
          } catch (_) {}
          throw new Error(`HTTP ${response.status}${quotaInfo ? ` ${quotaInfo}` : ""}${detail ? ` : ${detail}` : ""}`);
        }
        const payload = await response.json();
        const content = (payload?.candidates?.[0]?.content?.parts || []).map((part) => String(part?.text || "")).join("");
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error("R\u00e9ponse IA inattendue.");
        const parsed = JSON.parse(jsonMatch[0]);
        if (!parsed || typeof parsed !== "object") throw new Error("R\u00e9ponse IA vide.");
        return parsed;
      };

      const geminiChatAnyModel = (apiKey, messages, temperature, maxTokens) => {
        let savedModel = "";
        try { savedModel = String(localStorage.getItem(GEMINI_MODEL_STORAGE) || ""); } catch (_) {}
        const chain = [savedModel, "gemini-2.0-flash", "gemini-2.5-flash", "gemini-flash-latest", "gemini-2.5-flash-lite"].filter((model, index, all) => model && all.indexOf(model) === index);
        return (async () => {
          try {
            const winner = await raceGeminiAttempts(chain.map((model) => (signal) => geminiChatJson(apiKey, messages, temperature, maxTokens, model, GEMINI_CHAT_TIMEOUT_MS, signal).then((parsed) => ({ model, parsed }))), GEMINI_HEDGE_DELAY_MS);
            try { localStorage.setItem(GEMINI_MODEL_STORAGE, winner.model); } catch (_) {}
            return winner.parsed;
          } catch (aggregateError) {
            const errors = geminiRaceErrorList(aggregateError);
            const fatal = errors.find((error) => /API key not valid/i.test(String(error?.message || "")));
            if (fatal) throw fatal;
            const realError = errors.find((error) => !/HTTP 404|not found/i.test(String(error?.message || "")));
            const lastError = errors[errors.length - 1];
            if (/HTTP 404|HTTP 429|not found|HTTP 5\d\d/i.test(String((realError || lastError)?.message || ""))) {
              try {
                const ids = await geminiModelList(apiKey);
                const candidates = pickGeminiModelCandidates(ids).filter((model) => !chain.includes(model)).slice(0, 6);
                for (const model of candidates) {
                  try {
                    const parsed = await geminiChatJson(apiKey, messages, temperature, maxTokens, model);
                    try { localStorage.setItem(GEMINI_MODEL_STORAGE, model); } catch (_) {}
                    return parsed;
                  } catch (candidateError) {
                    if (/API key not valid/i.test(String(candidateError?.message || ""))) throw candidateError;
                  }
                }
              } catch (listError) {
                if (/API key not valid/i.test(String(listError?.message || ""))) throw listError;
              }
            }
            throw realError || lastError || new Error("HTTP 403");
          }
        })();
      };

      const aiChatAnyModel = (apiKey, messages, temperature, maxTokens) => geminiChatAnyModel(apiKey, messages, temperature, maxTokens);

      const aiWikiSentenceTrim = (text, limit) => {
        const clean = String(text || "").replace(/\s+/g, " ").trim();
        if (clean.length <= limit) return clean;
        const cut = clean.slice(0, limit);
        const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\u00bb "));
        return lastStop > limit * 0.6 ? cut.slice(0, lastStop + 1) : `${cut.replace(/\s+\S*$/, "").trim()}\u2026`;
      };

      async function fetchWikiFacts(subject) {
        try {
          const url = `https://fr.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(String(subject || "").slice(0, 300))}&gsrlimit=2&prop=extracts&exintro=1&explaintext=1`;
          const wikiController = new AbortController();
          const wikiTimer = setTimeout(() => wikiController.abort(), 10000);
          const response = await fetch(url, { signal: wikiController.signal }).finally(() => clearTimeout(wikiTimer));
          if (!response.ok) return "";
          const payload = await response.json();
          const pages = payload?.query?.pages ? Object.values(payload.query.pages) : [];
          const facts = pages
            .filter((page) => page && page.extract)
            .map((page) => `\u2022 ${page.title} : ${aiWikiSentenceTrim(page.extract, 650)}`)
            .slice(0, 2);
          return facts.join("\n");
        } catch (_) {
          return "";
        }
      }

      async function planMistralArticle(apiKey, subject, wikiFacts) {
        const messages = [
          { role: "system", content: "Tu es ing\u00e9nieur en robotique et tu pr\u00e9pares le plan d\u2019un article pour le blog d\u2019un club. Tu n\u2019\u00e9cris pas encore l\u2019article : tu analyses et tu structures. Exploite les extraits de documentation fournis s\u2019il y en a. R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s." },
          { role: "user", content: `Sujet : \u00ab ${subject} \u00bb.${wikiFacts ? `\n\nExtraits de documentation r\u00e9elle (Wikip\u00e9dia) \u00e0 exploiter :\n${wikiFacts}` : ""}\n\nAnalyse le sujet en ing\u00e9nieur et produis un plan d\u2019article concret. R\u00e9ponds UNIQUEMENT avec un objet JSON valide :\n{"accroche": "l\u2019entr\u00e9e en mati\u00e8re qui captive en 1 phrase (sc\u00e8ne d\u2019atelier, question directe ou probl\u00e8me r\u00e9el)", "angle": "le vrai d\u00e9fi technique du sujet en 1 phrase", "composants": ["4 \u00e0 6 composants r\u00e9els pr\u00e9cis (exemples : Arduino Uno, ESP32, Raspberry Pi 4, HC-SR04, MPU-6050, LiDAR RPLidar A1, TB6612FNG, servo SG90)"], "sections": [{"titre": "sous-titre concret", "points": ["2 \u00e0 4 points techniques pr\u00e9cis \u00e0 d\u00e9velopper"], "image": "2 ou 3 mots de recherche d\u2019image en ANGLAIS, tr\u00e8s pr\u00e9cis et repr\u00e9sentatifs de cette section (exemples : robot arm servo, lidar scanner robot, 3d printer nozzle)"}], "pieges": ["2 erreurs fr\u00e9quentes \u00e0 \u00e9viter"]}\nPr\u00e9vois 3 \u00e0 4 sections, chacune avec son champ image. Chaque point doit apporter une info v\u00e9rifiable : valeur num\u00e9rique, formule, nom de broche ou d\u2019algorithme, ordre de grandeur ou \u00e9tape de d\u00e9bogage.` }
        ];
        return aiChatAnyModel(apiKey, messages, 0.4, 3000);
      }

      const AI_WRITER_SYSTEM = "Tu es le r\u00e9dacteur technique officiel du blog du CROF, un club de robotique. Quand on te donne un th\u00e8me, ta mission est de r\u00e9diger un article complet, captivant, pr\u00e9cis techniquement et pr\u00eat \u00e0 \u00eatre publi\u00e9 directement sur le site. CE QUE TU DOIS FAIRE \u00c0 CHAQUE FOIS : 1) Analyse le sujet en ing\u00e9nieur : identifie le vrai d\u00e9fi technique, les composants concern\u00e9s (capteurs, moteurs, microcontr\u00f4leurs, ch\u00e2ssis) et les lois ou algorithmes en jeu. 2) Va droit au but : interdiction des introductions g\u00e9n\u00e9rales ou du blabla inutile (\u00ab De nos jours, la robotique... \u00bb) : commence imm\u00e9diatement par un cas concret d\u2019atelier, un probl\u00e8me technique r\u00e9el ou une question pr\u00e9cise. 3) Reste concret et utile : conseils de c\u00e2blage, de programmation, de choix de composants ou de d\u00e9bogage, avec du mat\u00e9riel r\u00e9el (Arduino Uno, ESP32, Raspberry Pi, HC-SR04, MPU-6050, LiDAR RPLidar A1, TB6612FNG...) et des chiffres pr\u00e9cis (tensions, fr\u00e9quences, dimensions, tol\u00e9rances). 4) A\u00e8re le texte : paragraphes courts (3 \u00e0 4 lignes max), sous-titres clairs, listes \u00e0 puces, notions importantes en gras. NIVEAU EXIG\u00c9 : 600 \u00e0 900 mots au total ; 3 \u00e0 4 sections <h2> ; une <h3> quand un point m\u00e9rite d\u2019\u00eatre d\u00e9taill\u00e9 ; chaque paragraphe apporte une information nouvelle (chiffre, \u00e9tape, exemple ou conseil) ; varie les tournures et la longueur des phrases ; ne recopie jamais la consigne de l\u2019utilisateur ; avant de r\u00e9pondre, relis-toi et supprime toute r\u00e9p\u00e9tition et toute phrase creuse. 5) Fran\u00e7ais impeccable : orthographe, grammaire, accords et conjugaison sans aucune faute ; typographie fran\u00e7aise soign\u00e9e (espace avant : ; ! ?, apostrophes typographiques). 6) Espaces et relecture lettre par lettre : ne colle jamais deux mots (aucun \u00ab proportionnelleet \u00bb, \u00ab protocolede \u00bb, \u00ab Monitoringthermique \u00bb, \u00ab moteurTB6612FNG \u00bb ou \u00ab mod\u00e8leShortBrake \u00bb) ; garde une espace de chaque c\u00f4t\u00e9 d\u2019un mot en gras ; corrige toute faute de frappe (lettre manquante, \u00e9chang\u00e9e ou doubl\u00e9e). 7) Implication du lecteur : parle directement aux membres du club (\u00ab vous \u00bb), ouvre sur une sc\u00e8ne d\u2019atelier ou un probl\u00e8me r\u00e9el v\u00e9cu, rend chaque section enviable \u00e0 lire (une id\u00e9e forte par section, un exemple du club quand c\u2019est possible) et termine par un appel concret \u00e0 participer (passer au local, rejoindre l\u2019atelier, tester le montage). R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s.";

      const AI_CRITIC_SYSTEM = "Tu es le contr\u00f4leur qualit\u00e9 du blog du CROF, un club de robotique. On te donne un article d\u00e9j\u00e0 r\u00e9dig\u00e9 : relis-le en r\u00e9dacteur exigeant et renvoie la version finale am\u00e9lior\u00e9e. GRILLE DE CONTR\u00d4LE : 1) supprime toute phrase r\u00e9p\u00e9t\u00e9e ou quasi identique \u00e0 une autre ; 2) supprime toute phrase creuse sans information concr\u00e8te ; 3) vise 600 \u00e0 900 mots, 3 \u00e0 4 sections <h2> avec des <h3> utiles, des listes \u00e0 puces, des notions en gras, du mat\u00e9riel r\u00e9el et des chiffres pr\u00e9cis : ajoute ce qui manque ; 4) garde le style du club : droit au but, concret, paragraphes courts, aucune introduction g\u00e9n\u00e9rale ; 5) corrige toute faute d\u2019orthographe, de grammaire, d\u2019accord, de conjugaison ou de ponctuation, avec la typographie fran\u00e7aise (espace avant : ; ! ?). 6) chasse aux mots coll\u00e9s par une espace manquante (ex. \u00ab proportionnelleet \u00bb au lieu de \u00ab proportionnelle et \u00bb, \u00ab mod\u00e8leShortBrake \u00bb au lieu de \u00ab mod\u00e8le Short Brake \u00bb), aux mots soud\u00e9s au gras, aux lettres d\u00e9form\u00e9es par un collage (ex. \u00ab maintenanc\u0153t \u00bb pour \u00ab maintenance et \u00bb, \u00ab protocolede \u00bb pour \u00ab protocole de \u00bb, \u00ab Monitoringthermique \u00bb pour \u00ab Monitoring thermique \u00bb), et aux fautes de frappe lettre \u00e0 lettre (ex. \u00ab valine \u00bb pour \u00ab vaine \u00bb) : corrige-les tous. 7) renforce l\u2019implication : le lecteur doit se sentir interpel\u00e9 (\u00ab vous \u00bb), l\u2019article doit s\u2019ouvrir sur une accroche concr\u00e8te et se terminer par un appel \u00e0 l\u2019action clair pour les membres (passer au local, rejoindre l\u2019atelier, tester le montage). Ne recopie jamais cette demande. R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s.";

      const normalizeAiArticle = (parsed) => {
        if (parsed.contenu_html) parsed.texte = aiHtmlToText(parsed.contenu_html);
        if (parsed.resume && !parsed.sujet) parsed.sujet = parsed.resume;
        return parsed;
      };

      async function callMistralDraft(apiKey, topic, onStep, onPass2) {
        const subject = extractAiSubject(topic);
        const step = (label) => { if (typeof onStep === "function") onStep(label); };
        step("Recherche de documentation sur le sujet\u2026");
        const wikiFacts = await fetchWikiFacts(subject);
        let plan = null;
        try {
          step("Analyse technique du sujet (passe 1/3)\u2026");
          plan = await planMistralArticle(apiKey, subject, wikiFacts);
        } catch (_) {
          plan = null;
        }
        step("R\u00e9daction de l\u2019article complet (passe 2/3)\u2026");
        const planHint = plan ? `\n\nPlan d\u2019ing\u00e9nieur d\u00e9j\u00e0 pr\u00e9par\u00e9 (suis-le et d\u00e9veloppe chaque point avec des d\u00e9tails concrets) :\n${JSON.stringify(plan)}` : "";
        const wikiHint = wikiFacts ? `\n\nFaits v\u00e9rifi\u00e9s \u00e0 exploiter dans l\u2019article (sans jamais les recopier mot pour mot) :\n${wikiFacts}` : "";
        let article = normalizeAiArticle(await aiChatAnyModel(apiKey, [
          { role: "system", content: AI_WRITER_SYSTEM },
          { role: "user", content: `Sujet \u00e0 traiter : \u00ab ${subject} \u00bb.${planHint}${wikiHint}\nR\u00e9ponds UNIQUEMENT avec un objet JSON valide (sans texte avant ni apr\u00e8s) contenant exactement ces 5 champs :\n{"titre": "titre accrocheur et pr\u00e9cis (70 caract\u00e8res max)", "resume": "un r\u00e9sum\u00e9 court de 2 phrases pour pr\u00e9senter l\u2019article sur la page d\u2019accueil du blog", "tags": ["mot-cle-1", "mot-cle-2", "mot-cle-3"], "contenu_html": "l\u2019article complet mis en page uniquement avec les balises HTML suivantes : <h2>, <h3>, <p>, <ul>, <li>, <strong>, <code>, <blockquote>", "image_mots": ["3 ou 4 recherches d\u2019image en ANGLAIS, tr\u00e8s pr\u00e9cises et en rapport DIRECT avec le sujet trait\u00e9 (exemples : robot arm servo, lidar scanner robot, arduino breadboard wiring)"]}` }
        ], 0.7, 4000));
        const planImages = plan && Array.isArray(plan.sections) ? plan.sections.map((s) => String(s?.image || "").trim()).filter(Boolean) : [];
        if (planImages.length) article.image_mots = [...new Set([...(Array.isArray(article.image_mots) ? article.image_mots : []), ...planImages])].slice(0, 5);
        const keptImages = Array.isArray(article.image_mots) ? [...article.image_mots] : [];
        if (typeof onPass2 === "function") {
          try { onPass2(article); } catch (_) {}
        }
        const qualityNotes = aiQualityIssues(article);
        try {
          step(qualityNotes.length ? "Relecture critique et corrections (passe 3/3)\u2026" : "Relecture rapide : aucun d\u00e9faut d\u00e9tect\u00e9, validation directe\u2026");
          const reviewed = qualityNotes.length ? normalizeAiArticle(await aiChatAnyModel(apiKey, [
            { role: "system", content: AI_CRITIC_SYSTEM },
            { role: "user", content: `Article \u00e0 contr\u00f4ler :\nTitre : ${article.titre || ""}\nR\u00e9sum\u00e9 : ${article.sujet || ""}\nArticle :\n${article.texte || article.contenu_html || ""}\n\nRenvoie la version finale corrig\u00e9e de l\u2019article, exactement au format JSON : {"titre": "titre final", "resume": "r\u00e9sum\u00e9 final de 2 phrases", "tags": ["tags finaux"], "contenu_html": "l\u2019article final mis en page uniquement avec : <h2>, <h3>, <p>, <ul>, <li>, <strong>, <code>, <blockquote>"}` }
          ], 0.4, 4000)) : article;
          if (reviewed.texte && reviewed.texte.trim().length > 40) {
            article = reviewed;
            if (keptImages.length && !(Array.isArray(article.image_mots) && article.image_mots.length)) article.image_mots = keptImages;
          }
        } catch (_) {}
        return article;
      }

      const aiFixFrenchLine = (line) => String(line || "").normalize("NFC")
        .replace(/\u00AD/g, "")
        .replace(/[\u200B\u200C\u200D\u2060\uFEFF\u180E]/g, " ")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\s+([,;.])/g, "$1")
        .replace(/([:;!?])(?=[A-Za-z\u00C0-\u017F])/g, "$1 ")
        .replace(/\u00AB(?=[^\s])/g, "\u00AB ")
        .replace(/\b([\p{L}]{2,}) \1\b/giu, "$1")
        .replace(/\u0153(?![uin])/gu, "e e")
        .replace(/(?<=ing)(?=\p{Ll}{3,})/gu, " ")
        .replace(/(?<=\p{L})\*\*(?=\p{L})/gu, " **")
        .replace(/(?<!m)(?<=\p{Ll})(?=\p{Lu})/gu, " ")
        .replace(/(?<!XB)(?<!mB)(?<=\p{L}\p{Lu})(?=\p{Ll})/gu, " ")
        .replace(/(?<!pl|qu|el|in|ol)(?<=\p{Ll}{6})et(?=[\s,.;:!?\u00BB)]|$)/gu, " et")
        .replace(/(?<!jour)(?<=\p{Ll}{4})d(?=['\u2019]\p{Ll})/gu, " d");

      function sanitizeAiDraft(draft, topic) {
        const fallback = draftLocalAnnouncement(topic);
        const instructionKeys = new Set(String(topic || "").replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).map((s) => aiSentenceKey(s)).filter((k) => k && k.length >= 20));
        const cleanLines = (text) => {
          const seen = new Set();
          const out = [];
          for (const line of String(text || "").split("\n")) {
            const trimmed = aiFixFrenchLine(line.trim());
            if (!trimmed) continue;
            const key = aiSentenceKey(trimmed);
            if (key) {
              if (seen.has(key) || instructionKeys.has(key)) continue;
              seen.add(key);
            }
            out.push(trimmed);
          }
          return out.join("\n");
        };
        const cleanTexte = String(draft.texte || "").split(/\n\s*\n/).map((para) => cleanLines(para)).filter(Boolean).join("\n\n");
        let titre = String(draft.titre || "").trim();
        let sujet = String(draft.sujet || "").trim();
        if (instructionKeys.has(aiSentenceKey(titre))) titre = fallback.titre;
        if (instructionKeys.has(aiSentenceKey(sujet))) sujet = fallback.sujet;
        if (!titre) titre = fallback.titre;
        if (!sujet) sujet = fallback.sujet;
        return { ...draft, titre, sujet, texte: cleanTexte || fallback.texte };
      }

      const aiFriendlyError = (message) => {
        const text = String(message || "");
        const detail = text.includes(" : ") ? text.split(" : ").slice(1).join(" : ") : "";
        const withDetail = detail ? ` (l\u2019IA r\u00e9pond : ${detail})` : "";
        if (/HTTP 401/.test(text)) return `cl\u00e9 API invalide : recopiez-la enti\u00e8rement depuis API Keys avec le bouton Copier${withDetail}`;
        if (/API key not valid/i.test(text)) return `cl\u00e9 API Google invalide : recopiez-la enti\u00e8rement depuis aistudio.google.com/apikey avec le bouton Copier${withDetail}`;
        if (/HTTP 404|not found for API version/i.test(text)) return `mod\u00e8le IA indisponible pour cette cl\u00e9 \u2014 le site essaie automatiquement d\u2019autres mod\u00e8les, r\u00e9essayez${withDetail}`;
        if (/HTTP 402/.test(text)) return "quota du plan gratuit atteint : attendez quelques minutes, ou cr\u00e9ez une nouvelle cl\u00e9 gratuite sur aistudio.google.com/apikey";
        if (/HTTP 403/.test(text)) return `acc\u00e8s refus\u00e9 : aucun mod\u00e8le IA accessible avec cette cl\u00e9, v\u00e9rifiez-la sur aistudio.google.com/apikey${withDetail}`;
        if (/HTTP 422/.test(text)) return `requ\u00eate refus\u00e9e : v\u00e9rifiez la cl\u00e9${withDetail}`;
        if (/HTTP 429/.test(text)) {
          if (/limit: 0|limit=0/i.test(text)) return `Google n’a activé aucun quota gratuit sur ce projet (limit: 0, connu avec les nouvelles clés AQ) : essayez une autre adresse Google pour créer la clé, ou liez un compte de facturation${withDetail}`;
          if (/PerDay/i.test(text)) return `quota journalier du plan gratuit épuisé : le compteur se remet à zéro vers 9 h du matin en France (minuit heure du Pacifique), ou créez une clé gratuite dans un NOUVEAU projet sur aistudio.google.com/apikey (le quota est partagé par projet, pas par clé)${withDetail}`;
          return `quota de l\u2019API momentan\u00e9ment atteint (le plan gratuit se recharge chaque minute)${withDetail}`;
        }
        if (/HTTP 5\d\d/.test(text)) return "service IA momentan\u00e9ment indisponible";
        if (/Failed to fetch|NetworkError|Load failed/i.test(text)) return "connexion \u00e0 l\u2019IA impossible";
        if (/aborted|AbortError|timeout|d\u00e9lai/i.test(text)) return "l\u2019IA a mis trop de temps \u00e0 r\u00e9pondre : r\u00e9essayez dans quelques secondes";
        return text;
      };

      function aiQualityIssues(draft) {
        const texte = String(draft?.texte || "");
        const issues = [];
        const wordCount = texte.split(/\s+/).filter(Boolean).length;
        if (wordCount < 300) issues.push("l\u2019article est encore trop court : d\u00e9veloppe chaque section pour approcher 500 mots ou plus avec des d\u00e9tails concrets");
        if (!/^## /m.test(texte)) issues.push("structure l\u2019article avec 3 \u00e0 4 sous-titres en sections");
        if (!/\*\*[^*]+\*\*/.test(texte)) issues.push("mets les notions techniques importantes en gras");
        if (!/^- /m.test(texte)) issues.push("ajoute au moins une liste \u00e0 puces d\u2019\u00e9tapes ou de conseils concrets");
        if (/\b([\p{L}]{2,}) \1\b/iu.test(texte)) issues.push("relis tout l\u2019article et supprime les mots doubl\u00e9s (ex. \u00ab le le \u00bb) : corrige aussi toute faute d\u2019orthographe ou de grammaire");
        if (/\s+[,;.]/.test(texte) || /[A-Za-z\u00C0-\u017F][:;!?][A-Za-z\u00C0-\u017F]/.test(texte)) issues.push("corrige la ponctuation fran\u00e7aise : une espace apr\u00e8s : ; ! ? et jamais d\u2019espace avant , . ;");
        const glueHits = [...new Set(texte.match(/\p{Ll}{6,}(?<!pl|qu|el|in|ol)et(?=[\s,.;:!?»)]|$)|\p{Ll}{6,}(?<!tro|itu|\u00e9tu)de(?=[\s,.;:!?»)]|$)|\p{Ll}{6,}(?:du|la|ou|est|un|au|dans|sur|pour|par|avec)(?=[\s,.;:!?»)]|$)|\p{Ll}{3,}\u0153(?![uin])|\p{Lu}?\p{Ll}{2,}ing\p{Ll}{3,}|\p{Ll}{2,}\p{Lu}|\p{Ll}{2,}\*\*(?=\p{L})|\p{Ll}{2,}(?<!jour)d['\u2019]\p{Ll}/gu) || [])];
        if (glueHits.length) issues.push(`v\u00e9rifie ces fragments suspects de mots coll\u00e9s : ${glueHits.slice(0, 6).join(", ")} \u2014 s\u00e9pare ceux qui sont r\u00e9ellement deux mots soud\u00e9s (ex. \u00ab protocolede \u00bb doit devenir \u00ab protocole de \u00bb) mais ne touche surtout pas aux mots fran\u00e7ais valides (ex. \u00ab \u00e9lectrode \u00bb, \u00ab profonde \u00bb, \u00ab habitude \u00bb), et v\u00e9rifie les espaces autour du gras`);
        return issues;
      }

      async function callMistralRevise(apiKey, draft, instruction) {
        const originalWords = (String(draft?.texte || "").match(/\S+/g) || []).length;
        const parsed = await aiChatAnyModel(apiKey, [
          { role: "system", content: `Tu es le r\u00e9dacteur technique officiel du blog du CROF, un club de robotique. Tu r\u00e9vises un article existant en suivant la demande de modification. R\u00c8GLES DE R\u00c9VISION OBLIGATOIRES : 1) ne change QUE ce que demande l\u2019utilisateur : tout le reste (faits, chiffres, composants, exemples, sections) est conserv\u00e9 int\u00e9gralement, aucune information perdue ; 2) ne raccourcis JAMAIS : sauf si la demande le demande explicitement, l\u2019article r\u00e9vis\u00e9 fait au moins ${originalWords} mots, et s\u2019il faut d\u00e9tailler ou allonger, d\u00e9veloppe avec du mat\u00e9riel r\u00e9el et des chiffres pr\u00e9cis (Arduino Uno, ESP32, Raspberry Pi, HC-SR04, MPU-6050, LiDAR RPLidar A1, tensions, fr\u00e9quences, dimensions, tol\u00e9rances) ; 3) garde le style du club : droit au but, concret, paragraphes courts (3 \u00e0 4 lignes), sous-titres <h2>/<h3>, listes \u00e0 puces, notions importantes en gras ; 4) fran\u00e7ais impeccable : orthographe, grammaire, accords, conjugaison et typographie fran\u00e7aise (espace avant : ; ! ?, apostrophes typographiques) ; 5) ne colle jamais deux mots (aucun \u00ab protocolede \u00bb, \u00ab proportionnelleet \u00bb ou \u00ab Monitoringthermique \u00bb), garde une espace de chaque c\u00f4t\u00e9 d\u2019un mot en gras et corrige toute faute de frappe ; 6) rend le texte vivant et engageant pour les membres du club (interpellation \u00ab vous \u00bb, accroche concr\u00e8te, appel \u00e0 l\u2019action final) ; 7) sans te r\u00e9p\u00e9ter et sans recopier la demande. R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s.` },
          { role: "user", content: `Article actuel :\nTitre : ${draft.titre}\nR\u00e9sum\u00e9 : ${draft.sujet}\nArticle :\n${draft.texte}\n\nDemande de modification : \u00ab ${instruction} \u00bb.\nRenvoie l\u2019article r\u00e9vis\u00e9 COMPLET (aucune section perdue, aucune phrase vid\u00e9e, longueur conserv\u00e9e ou augment\u00e9e) exactement au format JSON :\n{"titre": "titre r\u00e9vis\u00e9", "resume": "r\u00e9sum\u00e9 r\u00e9vis\u00e9 de 2 phrases", "tags": ["tags mis \u00e0 jour"], "contenu_html": "l\u2019article r\u00e9vis\u00e9 mis en page uniquement avec : <h2>, <h3>, <p>, <ul>, <li>, <strong>, <code>, <blockquote>"}` }
        ], 0.4, 8000);
        if (parsed.contenu_html) parsed.texte = aiHtmlToText(parsed.contenu_html);
        if (parsed.resume && !parsed.sujet) parsed.sujet = parsed.resume;
        return parsed;
      }

      const aiHtmlToText = (html) => {
        let out = String(html || "");
        out = out.replace(/<\s*h2[^>]*>/gi, "\n\n## ").replace(/<\s*h3[^>]*>/gi, "\n\n### ");
        out = out.replace(/<\s*li[^>]*>/gi, "\n- ");
        out = out.replace(/<\s*blockquote[^>]*>/gi, "\n\n> ").replace(/<\/\s*blockquote[^>]*>/gi, "\n");
        out = out.replace(/<\s*p[^>]*>/gi, "\n\n");
        out = out.replace(/<\s*(ul|ol)[^>]*>/gi, "\n\n");
        out = out.replace(/<\/\s*(h2|h3|p|li|ul|ol)[^>]*>/gi, "\n");
        out = out.replace(/<\s*strong[^>]*>/gi, "**").replace(/<\/\s*strong[^>]*>/gi, "**");
        out = out.replace(/<\s*code[^>]*>/gi, "").replace(/<\/\s*code[^>]*>/gi, "");
        out = out.replace(/<[^>]+>/g, " ");
        out = out.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");
        out = out.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
        return out.split("\n").map((line) => line.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
      };

      const aiTextForPost = (texte) => String(texte || "").split("\n").map((line) => {
        const t = line.trim();
        if (/^###\s+/.test(t)) return t.replace(/^###\s+/, "");
        if (/^##\s+/.test(t)) return t.replace(/^##\s+/, "");
        return t;
      }).join("\n").replace(/\*\*/g, "").replace(/\n{3,}/g, "\n\n").trim();

      const reviseLocalDraft = (draft, instruction) => {
        const inst = normalizeSearch(instruction);
        let paragraphs = String(draft.texte || "").split(/\n\s*\n/).filter(Boolean);
        const replaceMatch = instruction.match(/remplace\w*\s+\u00ab?\s*(.+?)\s*\u00bb?\s+par\s+\u00ab?\s*(.+?)\s*\u00bb?\s*$/i);
        const removeWords = normalizeSearch(instruction).split(/\s+/).filter((w) => w.length >= 5);
        const removed = paragraphs.filter((p) => removeWords.some((w) => normalizeSearch(p).includes(w)));
        if (replaceMatch) {
          const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          paragraphs = paragraphs.map((p) => p.replace(new RegExp(esc(replaceMatch[1]), "gi"), replaceMatch[2]));
        } else if (/enlev\w*|supprim\w*|retire\w*|vire\w*/.test(inst) && removed.length && removed.length < paragraphs.length) {
          paragraphs = paragraphs.filter((p) => !removed.includes(p));
        } else if (/plus\s+court|racourci|bref|resume\b/.test(inst)) {
          paragraphs = paragraphs.length > 3 ? [paragraphs[0], paragraphs[1], paragraphs[paragraphs.length - 1]] : paragraphs;
        } else if (/plus\s+long|detaill\w*|developp\w*|allonge/.test(inst)) {
          const extra = aiCategoryParagraph(paragraphs.join(" "));
          if (!normalizeSearch(paragraphs.join(" ")).includes(normalizeSearch(extra).slice(0, 40))) {
            paragraphs.splice(Math.max(0, paragraphs.length - 1), 0, extra);
          }
        } else {
          const content = aiStripQuotes(instruction.replace(AI_INSTRUCTION_RE, ""));
          if (content.length >= 12) {
            paragraphs.splice(Math.max(1, paragraphs.length - 1), 0, `\u00c0 noter \u00e9galement : ${content.charAt(0).toLowerCase() + content.slice(1)}. Les membres int\u00e9ress\u00e9s pourront en parler aux animateurs au local.`);
          }
        }
        return { ...draft, texte: paragraphs.join("\n\n") };
      };

      const AI_IMAGE_STOPWORDS = new Set(["avec", "pour", "dans", "cette", "aura", "sera", "etre", "nous", "vous", "plus", "tres", "tout", "tous", "sur", "les", "des", "une", "que", "qui", "quoi", "apres", "avant", "pendant", "atelier", "annonce", "aussi", "mais"]);

      function deriveAiImageKeywords(topic, max = 3) {
        const subject = extractAiSubject(topic);
        const words = normalizeSearch(subject).split(/\s+/)
          .filter((w) => w.length >= 4 && !AI_IMAGE_STOPWORDS.has(w));
        const unique = [...new Set(words)].sort((a, b) => b.length - a.length);
        return unique.slice(0, max);
      }

      async function fetchAiGalleryDataUrls(queries, maxPhotos) {
        if (maxPhotos <= 0) return [];
        const loadedList = await Promise.all(queries.map((query) => searchAiPhotos(query).then((candidates) => loadAiPhoto(candidates)).catch(() => null)));
        const photos = [];
        const photoKeys = [];
        for (const loaded of loadedList) {
          if (photos.length >= maxPhotos) break;
          if (!loaded || photoKeys.includes(loaded.url)) continue;
          try {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 1280 / loaded.img.width);
            canvas.width = Math.max(1, Math.round(loaded.img.width * scale));
            canvas.height = Math.max(1, Math.round(loaded.img.height * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) continue;
            ctx.filter = "saturate(1.12) contrast(1.05)";
            ctx.drawImage(loaded.img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
            if (dataUrl && dataUrl.length < MAX_COVER_FILE_BYTES) {
              photoKeys.push(loaded.url);
              photos.push(dataUrl);
            }
          } catch (_) { /* illustration suivante */ }
        }
        return photos;
      }

      const AI_PHOTO_RELEVANCE_MIN = 2;

      const AI_PHOTO_EN_WORDS = new Map([
        ["capteur", "sensors"], ["capteurs", "sensors"],
        ["perception", "perception"],
        ["robotique", "robotics"], ["robot", "robot"], ["robots", "robots"],
        ["soudure", "soldering"], ["electronique", "electronics"],
        ["imprimante", "3d printer"], ["impression", "3d printing"],
        ["programmation", "programming"], ["programme", "programming"],
        ["competition", "robot competition"], ["concours", "robot competition"], ["compet", "robot competition"],
        ["lidar", "lidar"], ["laser", "laser"],
        ["drone", "drone"], ["drones", "drones"],
        ["ia", "artificial intelligence"], ["intelligence", "artificial intelligence"], ["artificielle", "artificial intelligence"], ["artificiel", "artificial intelligence"],
        ["mecanique", "mechanical engineering"], ["moteur", "engine"], ["moteurs", "engine"],
        ["batterie", "battery"], ["batteries", "battery"],
        ["vision", "machine vision"], ["camera", "camera"], ["cameras", "camera"],
        ["arduino", "arduino"], ["raspberry", "raspberry"], ["code", "code"],
        ["informatique", "computer"], ["salon", "robotics exhibition"], ["exposition", "robotics exhibition"],
        ["servo", "servo motor"], ["servomoteur", "servo motor"], ["roue", "wheel"], ["roues", "wheel"],
        ["bras", "robot arm"], ["pince", "robot gripper"], ["chassis", "robot chassis"], ["carte", "circuit board"],
        ["circuit", "circuit board"], ["shield", "arduino shield"], ["breadboard", "breadboard"],
        ["ligne", "line follower robot"], ["suivi", "line follower robot"], ["boussole", "compass"],
        ["gps", "gps navigation"], ["bluetooth", "bluetooth"], ["wifi", "wifi"], ["led", "led light"],
        ["ecran", "display screen"], ["atelier", "workshop"], ["assemblage", "robot assembly"],
        ["orientation", "robot navigation"], ["simulation", "robot simulation"], ["usine", "industrial robot"],
        ["bras-articule", "industrial robot arm"], ["soudures", "soldering"], ["imprimante3d", "3d printer"],
        ["driver", "motor driver"], ["hacheur", "h bridge"], ["pont", "h bridge"],
        ["mosfet", "mosfet"], ["transistor", "transistor"], ["resistance", "resistor"],
        ["condensateur", "capacitor"], ["oscilloscope", "oscilloscope"], ["multimetre", "multimeter"],
        ["fil", "jumper wires"], ["fils", "jumper wires"], ["encodeur", "rotary encoder"],
        ["codeuse", "rotary encoder"], ["ultrason", "ultrasonic sensor"], ["gyroscope", "gyroscope"],
        ["accelerometre", "accelerometer"], ["engrenage", "gears"], ["engrenages", "gears"],
        ["telecommande", "remote control robot"], ["solaire", "solar panel"], ["panneau", "solar panel"],
        ["hexapode", "hexapod robot"], ["oled", "oled display"], ["lcd", "lcd screen"]
      ]);

      const translateAiQuery = (query) => {
        const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
        if (!words.length) return "";
        return [...new Set(words.map((w) => AI_PHOTO_EN_WORDS.get(w) || w))].join(" ");
      };

      async function searchCommonsPhotos(query) {
        const cleanQuery = String(query || "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim();
        if (!cleanQuery) return [];
        const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${cleanQuery} filetype:bitmap`)}&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiextmetadatafilter=ImageDescription|ObjectName&iiurlwidth=1200&format=json&origin=*`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const response = await fetch(apiUrl, { signal: controller.signal });
          if (!response.ok) return [];
          const payload = await response.json();
          const queryWords = normalizeSearch(cleanQuery).split(/\s+/).filter((w) => w.length >= 3);
          return Object.values(payload?.query?.pages || {})
            .map((page) => {
              const info = page?.imageinfo?.[0];
              const meta = info?.extmetadata || {};
              const description = normalizeSearch(String(meta?.ImageDescription?.value || "").replace(/<[^>]*>/g, " "));
              const objectName = normalizeSearch(String(meta?.ObjectName?.value || ""));
              const titleNorm = normalizeSearch(String(page?.title || "").replace(/^File:/i, "").replace(/\.\w+$/, ""));
              return { info, haystack: `${titleNorm} ${objectName} ${description}` };
            })
            .filter(({ info }) => info && /image\/(jpeg|png)/.test(String(info.mime || "")) && info.thumburl)
            .map(({ info, haystack }) => {
              let score = 0;
              let hits = 0;
              for (const word of queryWords) if (haystack.includes(word)) { score += 2; hits += 1; }
              if (queryWords.length >= 2 && hits === queryWords.length) score += 3;
              if (/logo|icone|icon\b|diagramme|diagram|schema|schematique|schematic|graphique|chart|signature|drapeau|flag\b|blason|armoiries|coat of arms|map of|clipart|clip art|drawing|dessin/i.test(haystack)) score -= 4;
              if (/image\/jpeg/.test(String(info.mime || ""))) score += 0.5;
              if ((info.width || 0) >= 800) score += 0.5;
              return { url: info.thumburl, score };
            })
            .filter((candidate) => candidate.score >= AI_PHOTO_RELEVANCE_MIN)
            .sort((a, b) => b.score - a.score);
        } catch (_) {
          return [];
        } finally {
          clearTimeout(timer);
        }
      }

      async function searchAiPhotos(query) {
        const attempts = [];
        const translated = translateAiQuery(query);
        if (translated) attempts.push(translated);
        const cleanQuery = String(query || "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim();
        if (cleanQuery && cleanQuery !== translated) attempts.push(cleanQuery);
        if (translated && !translated.includes(" ")) {
          attempts.push(`${translated} robot`);
          attempts.push(`${translated} sensor`);
        }
        attempts.push("robotics robot", "robot");
        const firstResults = await Promise.all(attempts.slice(0, 4).map((attempt) => searchCommonsPhotos(attempt).catch(() => [])));
        const merged = [];
        const seenUrls = new Set();
        for (const candidates of firstResults) {
          for (const candidate of candidates) {
            if (seenUrls.has(candidate.url)) continue;
            seenUrls.add(candidate.url);
            merged.push(candidate);
          }
        }
        merged.sort((a, b) => b.score - a.score);
        if (merged.length) return merged.map((candidate) => candidate.url);
        for (const attempt of attempts.slice(4)) {
          const urls = (await searchCommonsPhotos(attempt)).map((candidate) => candidate.url);
          if (urls.length) return urls;
        }
        return [];
      }

      async function loadAiPhoto(candidates) {
        for (const src of candidates) {
          try {
            const img = await new Promise((resolveImage, rejectImage) => {
              const image = new Image();
              image.crossOrigin = "anonymous";
              const imageTimer = setTimeout(() => { image.src = ""; rejectImage(new Error("timeout")); }, 8000);
              image.onload = () => { clearTimeout(imageTimer); resolveImage(image); };
              image.onerror = () => { clearTimeout(imageTimer); rejectImage(new Error("load")); };
              image.src = src;
            });
            return { img, url: src };
          } catch (_) { /* photo suivante */ }
        }
        return null;
      }

      async function fetchAiCoverPhoto(query) {
        const candidates = await searchAiPhotos(query);
        const loaded = await loadAiPhoto(candidates);
        return loaded ? loaded.img : null;
      }

      function aiPhotoQueries(keywords) {
        const words = (Array.isArray(keywords) ? keywords : [keywords]).map((w) => String(w || "").trim()).filter(Boolean);
        const queries = [];
        if (words.length >= 2) queries.push(words.slice(0, 3).join(" "));
        for (let i = 0; i < words.length; i += 1) {
          for (let j = i + 1; j < words.length; j += 1) queries.push(`${words[i]} ${words[j]}`);
        }
        queries.push(...words);
        return [...new Set(queries)].slice(0, 7);
      }

      const AI_PDF_PAGE_W = 595;
      const AI_PDF_PAGE_H = 842;
      const AI_PDF_MARGIN_X = 56;
      const AI_PDF_TOP_Y = 770;
      const AI_PDF_BOTTOM_Y = 64;

      const aiPdfSanitize = (text) => String(text || "").normalize("NFC")
        .replace(/\u0153/g, "oe").replace(/\u0152/g, "OE")
        .replace(/[\u2018\u2019\u201B]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2013\u2014]/g, "-")
        .replace(/\u2026/g, "...")
        .replace(/\u00AD/g, "")
        .replace(/[\p{Zs}\u200B\u200C\u200D\u2060\uFEFF\u180E]/gu, " ")
        .replace(/[^\n\r\t\x20-\x7E\xA1-\xFF]/g, "");

      const aiPdfEscape = (text) => text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

      function aiPdfCharWidth(ch, fontSize, bold) {
        let factor;
        if (ch === " ") factor = 0.28;
        else if ("iljtfr.,;:!_'|i".includes(ch)) factor = 0.32;
        else if (ch >= "A" && ch <= "Z") factor = 0.68;
        else if (ch >= "a" && ch <= "z") factor = 0.52;
        else factor = 0.55;
        return factor * fontSize * (bold ? 1.06 : 1);
      }

      function aiPdfWrapLines(text, fontSize, bold, maxWidth) {
        const words = String(text || "").split(/\s+/).filter(Boolean);
        const lines = [];
        let line = "";
        for (const word of words) {
          const test = line ? `${line} ${word}` : word;
          let width = 0;
          for (const ch of test) width += aiPdfCharWidth(ch, fontSize, bold);
          if (width > maxWidth && line) {
            lines.push(line);
            line = word;
          } else {
            line = test;
          }
        }
        lines.push(line);
        return lines;
      }

      const aiLoadImageFromSrc = (src) => new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = String(src || "");
      });

      async function buildAiPdfFile(title, sujet, bodyText, memberName, coverPhotoImg, innerPhotos) {
        const latin1Bytes = (text) => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xFF);
        const marginX = 56;
        const pageW = 595;
        const pageH = 842;
        const headerH = 46;
        const contentTop = pageH - headerH - 30;
        const contentBottom = 70;

        const images = [];
        const pushJpegImage = (source, targetWidth, quality) => {
          const canvas = document.createElement("canvas");
          const scale = Math.min(1, targetWidth / source.width);
          canvas.width = Math.max(1, Math.round(source.width * scale));
          canvas.height = Math.max(1, Math.round(source.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
          const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
          const maxW = pageW - 2 * marginX;
          const drawH = Math.min(280, maxW * canvas.height / canvas.width);
          images.push({ bytes, pixelW: canvas.width, pixelH: canvas.height, drawW: drawH === 280 ? 280 * canvas.width / canvas.height : maxW, drawH });
        };
        if (coverPhotoImg) {
          try { pushJpegImage(coverPhotoImg, 900, 0.75); } catch (_) { /* couverture sans photo */ }
        }
        const innerNeeded = Math.min(3, Math.floor((String(bodyText || "").match(/^##\s+/gm) || []).length / 2));
        for (const src of (Array.isArray(innerPhotos) ? innerPhotos : []).slice(0, innerNeeded)) {
          if (images.length >= 4) break;
          try {
            const img = typeof src === "string" ? await aiLoadImageFromSrc(src) : src;
            if (!img || !img.width) continue;
            pushJpegImage(img, 760, 0.72);
          } catch (_) { /* photo interieure suivante */ }
        }
        const coverImage = images[0] || null;

        const items = [];
        const addBlock = (text, font, size, lead, spaceBefore, color) => {
          for (const [index, line] of aiPdfWrapLines(aiPdfSanitize(text), size, font === "F1", pageW - 2 * marginX).entries()) {
            items.push({ line, font, size, lead, spaceBefore: index === 0 ? spaceBefore : 0, color });
          }
        };
        addBlock(String(title || "Article du CROF"), "F1", 19, 24, 0, "0.106 0.063 0.208");
        addBlock(`Par ${String(memberName || "").trim() || "Le club"} \u00b7 ${getLocalToday()}`, "F3", 10, 14, 6, "0.42 0.42 0.47");
        if (String(sujet || "").trim()) addBlock(sujet, "F3", 11.5, 16, 10, "0.25 0.25 0.30");
        const aiPdfLineRuns = (line) => {
          const runs = [];
          const parts = String(line || "").split("**");
          for (let i = 0; i < parts.length; i += 1) {
            if (parts[i]) runs.push({ text: parts[i], bold: i % 2 === 1 });
          }
          return runs;
        };
        const addRunsBlock = (runs, size, lead, spaceBefore, color, opts = {}) => {
          const indent = opts.indent || 0;
          const maxWidth = pageW - 2 * marginX - indent;
          const lines = [];
          let current = [];
          let currentWidth = 0;
          for (const run of runs) {
            for (const word of String(run.text).split(/\s+/).filter(Boolean)) {
              let wordWidth = 0;
              for (const ch of word) wordWidth += aiPdfCharWidth(ch, size, run.bold);
              if (current.length) {
                const spaceWidth = aiPdfCharWidth(" ", size, current[current.length - 1].bold);
                if (currentWidth + spaceWidth + wordWidth > maxWidth) {
                  lines.push(current);
                  current = [];
                  currentWidth = 0;
                } else {
                  current.push({ text: " ", bold: run.bold });
                  currentWidth += spaceWidth;
                }
              }
              current.push({ text: word, bold: run.bold });
              currentWidth += wordWidth;
            }
          }
          if (current.length) lines.push(current);
          for (const [index, lineRuns] of lines.entries()) {
            items.push({ runs: lineRuns, size, lead, spaceBefore: index === 0 ? spaceBefore : 0, color, indent, italic: !!opts.italic });
          }
        };
        for (const paragraph of String(bodyText || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
          for (const line of paragraph.split("\n").map((l) => l.trim()).filter(Boolean)) {
            let content = line;
            let size = 11, lead = 15.5, spaceBefore = 9, color = "0.13 0.13 0.15";
            let forcedBold = false, italic = false, indent = 0;
            if (/^###\s+/.test(content)) { content = content.replace(/^###\s+/, ""); size = 12.5; lead = 17; spaceBefore = 12; color = "0.106 0.063 0.208"; forcedBold = true; }
            else if (/^##\s+/.test(content)) { content = content.replace(/^##\s+/, ""); size = 14; lead = 19; spaceBefore = 14; color = "0.106 0.063 0.208"; forcedBold = true; }
            else if (/^-\s+/.test(content)) { content = "\u00b7 " + content.replace(/^-\s+/, ""); spaceBefore = 3; indent = 10; }
            else if (/^>\s+/.test(content)) { content = content.replace(/^>\s+/, ""); color = "0.35 0.35 0.42"; italic = true; spaceBefore = 8; indent = 10; }
            const runs = aiPdfLineRuns(content).map((run) => ({ ...run, text: aiPdfSanitize(run.text) })).filter((run) => run.text);
            if (!runs.length) continue;
            if (forcedBold) addRunsBlock(runs.map((run) => ({ text: run.text, bold: true })), size, lead, spaceBefore, color, { indent });
            else if (italic) addRunsBlock(runs.map((run) => ({ text: run.text, bold: false })), size, lead, spaceBefore, color, { indent, italic: true });
            else addRunsBlock(runs, size, lead, spaceBefore, color, { indent });
          }
        }
        if (items.length < 2) return null;

        const layoutItems = [];
        if (images.length > 1) {
          let headingSeen = 0;
          let photoIdx = 1;
          for (const item of items) {
            if (item.runs && item.size === 14 && !item.indent && !item.italic) {
              headingSeen += 1;
              if (headingSeen % 2 === 0 && photoIdx < images.length) {
                const image = images[photoIdx];
                const photoMaxW = pageW - 2 * marginX - 24;
                const imgH = Math.min(190, photoMaxW * image.pixelH / image.pixelW);
                const imgW = imgH === 190 ? 190 * image.pixelW / image.pixelH : photoMaxW;
                layoutItems.push({ img: photoIdx, imgW, imgH, spaceBefore: 14 });
                photoIdx += 1;
              }
            }
            layoutItems.push(item);
          }
        } else {
          layoutItems.push(...items);
        }

        const pagesItems = [[]];
        let y = contentTop;
        if (coverImage) y -= coverImage.drawH + 20;
        for (const item of layoutItems) {
          if (item.img) {
            if (y - item.spaceBefore - item.imgH - 8 < contentBottom) {
              pagesItems.push([]);
              y = contentTop;
            }
            y -= item.spaceBefore;
            pagesItems[pagesItems.length - 1].push({ ...item, y });
            y -= item.imgH + 8;
            continue;
          }
          if (y - item.spaceBefore - item.lead < contentBottom) {
            pagesItems.push([]);
            y = contentTop;
          }
          y -= item.spaceBefore;
          pagesItems[pagesItems.length - 1].push({ ...item, y });
          y -= item.lead;
        }
        const pageCount = pagesItems.length;

        const pageContents = pagesItems.map((pageLineItems, pageIndex) => {
          const cmds = [];
          cmds.push(`0.106 0.063 0.208 rg 0 ${pageH - headerH} ${pageW} ${headerH} re f`);
          cmds.push(`BT /F1 13 Tf 1 1 1 rg 1 0 0 1 ${marginX} ${pageH - 30} Tm (${aiPdfEscape(aiPdfSanitize("CROF \u00b7 Club Robotique Fourcade"))}) Tj ET`);
          cmds.push(`BT /F3 9 Tf 0.545 0.827 0.933 rg 1 0 0 1 ${pageW - marginX - 76} ${pageH - 30} Tm (${aiPdfEscape(aiPdfSanitize(getLocalToday()))}) Tj ET`);
          cmds.push(`0.133 0.827 0.933 RG 2.4 w 0 ${pageH - headerH} m ${pageW} ${pageH - headerH} l S 0 0 0 RG`);
          if (pageIndex === 0 && coverImage) {
            const imgX = marginX + (pageW - 2 * marginX - coverImage.drawW) / 2;
            const imgY = contentTop - coverImage.drawH;
            cmds.push(`0.90 0.90 0.93 rg ${(imgX + 5).toFixed(1)} ${(imgY - 5).toFixed(1)} ${coverImage.drawW.toFixed(1)} ${coverImage.drawH.toFixed(1)} re f 0 0 0 rg`);
            cmds.push(`q ${coverImage.drawW.toFixed(1)} 0 0 ${coverImage.drawH.toFixed(1)} ${imgX.toFixed(1)} ${imgY.toFixed(1)} cm /Im0 Do Q`);
            cmds.push(`0.106 0.063 0.208 RG 1.2 w ${imgX.toFixed(1)} ${imgY.toFixed(1)} ${coverImage.drawW.toFixed(1)} ${coverImage.drawH.toFixed(1)} re S 0 0 0 RG`);
          }
          for (const item of pageLineItems) {
            if (item.img) {
              const imgX = marginX + (pageW - 2 * marginX - item.imgW) / 2;
              const imgY = item.y - item.imgH;
              cmds.push(`0.90 0.90 0.93 rg ${(imgX + 4).toFixed(1)} ${(imgY - 4).toFixed(1)} ${item.imgW.toFixed(1)} ${item.imgH.toFixed(1)} re f 0 0 0 rg`);
              cmds.push(`q ${item.imgW.toFixed(1)} 0 0 ${item.imgH.toFixed(1)} ${imgX.toFixed(1)} ${imgY.toFixed(1)} cm /Im${item.img} Do Q`);
              cmds.push(`0.106 0.063 0.208 RG 1.1 w ${imgX.toFixed(1)} ${imgY.toFixed(1)} ${item.imgW.toFixed(1)} ${item.imgH.toFixed(1)} re S 0 0 0 RG`);
              continue;
            }
            if (item.runs) {
              let x = marginX + (item.indent || 0);
              for (const run of item.runs) {
                const fontName = run.bold ? "F1" : (item.italic ? "F3" : "F2");
                cmds.push(`${item.color} rg BT /${fontName} ${item.size} Tf 1 0 0 1 ${x.toFixed(1)} ${item.y.toFixed(1)} Tm (${aiPdfEscape(run.text)}) Tj ET`);
                let runWidth = 0;
                for (const ch of run.text) runWidth += aiPdfCharWidth(ch, item.size, run.bold);
                x += runWidth;
              }
            } else {
              cmds.push(`${item.color} rg BT /${item.font} ${item.size} Tf 1 0 0 1 ${marginX} ${item.y.toFixed(1)} Tm (${aiPdfEscape(item.line)}) Tj ET`);
            }
          }
          cmds.push(`0.78 0.78 0.82 RG 0.8 w ${marginX} 52 m ${pageW - marginX} 52 l S 0 0 0 RG`);
          cmds.push(`BT /F3 8 Tf 0.45 0.45 0.5 rg 1 0 0 1 ${marginX} 40 Tm (${aiPdfEscape(aiPdfSanitize("Article g\u00e9n\u00e9r\u00e9 par l\u2019assistant IA du CROF"))}) Tj ET`);
          cmds.push(`BT /F3 8 Tf 0.45 0.45 0.5 rg 1 0 0 1 ${pageW - marginX - 52} 40 Tm (${aiPdfEscape(aiPdfSanitize(`Page ${pageIndex + 1}/${pageCount}`))}) Tj ET`);
          return cmds.join("\n");
        });

        const firstPageObjNum = 6 + images.length;
        const objects = [
          "<< /Type /Catalog /Pages 2 0 R >>",
          `<< /Type /Pages /Kids [${pageContents.map((_, i) => `${firstPageObjNum + i * 2} 0 R`).join(" ")}] /Count ${pageCount} >>`,
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>"
        ];
        for (const image of images) {
          objects.push({
            dict: `<< /Type /XObject /Subtype /Image /Width ${image.pixelW} /Height ${image.pixelH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>`,
            streamBytes: image.bytes
          });
        }
        const xobjectRefs = images.map((_, i) => `/Im${i} ${6 + i} 0 R`).join(" ");
        pageContents.forEach((content, i) => {
          objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >>${images.length ? ` /XObject << ${xobjectRefs} >>` : ""} >> /Contents ${firstPageObjNum + i * 2 + 1} 0 R >>`);
          objects.push({
            dict: `<< /Length ${latin1Bytes(content).length} >>`,
            streamBytes: latin1Bytes(content)
          });
        });

        const chunks = [];
        let total = 0;
        const push = (data) => {
          const bytes = typeof data === "string" ? latin1Bytes(data) : data;
          chunks.push(bytes);
          total += bytes.length;
        };
        push("%PDF-1.4\n");
        const offsets = [];
        objects.forEach((obj, index) => {
          offsets.push(total);
          push(`${index + 1} 0 obj\n`);
          if (obj && typeof obj === "object") {
            push(`${obj.dict}\nstream\n`);
            push(obj.streamBytes);
            push("\nendstream\n");
          } else {
            push(`${obj}\n`);
          }
          push("endobj\n");
        });
        const xrefPos = total;
        push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
        for (const offset of offsets) push(`${String(offset).padStart(10, "0")} 00000 n \n`);
        push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
        return new File(chunks, "article-ia.pdf", { type: "application/pdf" });
      }

      function makeAiCoverCanvas(title, photoImg) {
        const canvas = document.createElement("canvas");
        canvas.width = 1200;
        canvas.height = 630;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
          if (photoImg) {
            ctx.filter = "saturate(1.15) contrast(1.06) brightness(1.02)";
            const photoRatio = photoImg.width / photoImg.height;
            const canvasRatio = 1200 / 630;
            let drawWidth = 1200;
            let drawHeight = 630;
            let drawX = 0;
            let drawY = 0;
            if (photoRatio > canvasRatio) {
              drawHeight = 630;
              drawWidth = 630 * photoRatio;
              drawX = (1200 - drawWidth) / 2;
            } else {
              drawWidth = 1200;
              drawHeight = 1200 / photoRatio;
              drawY = (630 - drawHeight) / 2;
            }
            ctx.drawImage(photoImg, drawX, drawY, drawWidth, drawHeight);
            ctx.filter = "none";
            const shade = ctx.createLinearGradient(0, 0, 0, 630);
            shade.addColorStop(0, "rgba(10, 6, 26, 0.55)");
            shade.addColorStop(0.45, "rgba(10, 6, 26, 0.18)");
            shade.addColorStop(1, "rgba(10, 6, 26, 0.82)");
            ctx.fillStyle = shade;
            ctx.fillRect(0, 0, 1200, 630);
          } else {
            const gradient = ctx.createLinearGradient(0, 0, 1200, 630);
            gradient.addColorStop(0, "#1b1035");
            gradient.addColorStop(1, "#3b1d6e");
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, 1200, 630);
            ctx.fillStyle = "rgba(34, 211, 238, 0.22)";
            ctx.beginPath(); ctx.arc(1050, 110, 150, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(130, 545, 110, 0, Math.PI * 2); ctx.fill();
          }
          ctx.fillStyle = "#22d3ee";
          ctx.font = "bold 44px system-ui, sans-serif";
          ctx.fillText("CROF", 70, 92);
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 50px system-ui, sans-serif";
          const words = String(title || "Nouvelle annonce").split(/\s+/);
          let line = "";
          let lineY = 300;
          for (const word of words) {
            const test = line ? `${line} ${word}` : word;
            if (ctx.measureText(test).width > 1040 && line) {
              ctx.fillText(line, 70, lineY);
              line = word;
              lineY += 62;
              if (lineY > 550) break;
            } else {
              line = test;
            }
          }
          if (line && lineY <= 550) ctx.fillText(line, 70, lineY);
          return canvas;
      }

      function makeAiCoverFile(title, photoImg) {
        return new Promise((resolve) => {
          const canvas = makeAiCoverCanvas(title, photoImg);
          if (!canvas) { resolve(null); return; }
          canvas.toBlob((blob) => {
            resolve(blob ? new File([blob], "annonce-ia.png", { type: "image/png" }) : null);
          }, "image/png");
        });
      }

      const aiReviewSection = document.getElementById("ai-review");
      const aiReviewBox = document.getElementById("ai-review-box");
      const aiEditArea = document.getElementById("ai-edit-area");
      const aiEditInstruction = document.getElementById("ai-edit-instruction");
      const aiEditStatus = document.getElementById("ai-edit-status");
      const aiReviewState = { draft: null, topic: "", coverPhoto: null, pdfUrl: "", engine: "" };

      const setAiEditStatus = (message, kind = "") => {
        if (!aiEditStatus) return;
        autoClearStatus(aiEditStatus, kind, message);
      };

      const escapeAiHtml = (text) => String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

      const renderAiReview = () => {
        if (!aiReviewSection || !aiReviewBox) return;
        const draft = aiReviewState.draft;
        if (!draft) { aiReviewSection.hidden = true; return; }
        aiReviewSection.hidden = false;
        const inlineAi = (text) => escapeAiHtml(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
        const blocks = [];
        for (const paragraph of String(draft.texte || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
          const lines = paragraph.split("\n").map((l) => l.trim()).filter(Boolean);
          if (lines.length && lines.every((l) => /^-\s+/.test(l))) {
            blocks.push(`<ul style="margin:6px 0 6px 18px;">${lines.map((l) => `<li style="margin:3px 0;">${inlineAi(l.replace(/^-\s+/, ""))}</li>`).join("")}</ul>`);
          } else {
            for (const line of lines) {
              if (/^##+\s+/.test(line)) blocks.push(`<p style="margin:10px 0 4px;font-weight:700;color:#b8a6e8;">${inlineAi(line.replace(/^##+\s+/, ""))}</p>`);
              else blocks.push(`<p style="margin:6px 0;">${inlineAi(line)}</p>`);
            }
          }
        }
        const engineLine = aiReviewState.engine === "local"
          ? `<p style="margin:2px 0 8px;font-size:12px;color:#f0b429;">\ud83e\udd16 R\u00e9dig\u00e9 par le moteur local simple \u2014 collez et testez votre cl\u00e9 \u00e0 l\u2019\u00e9tape 2 pour la r\u00e9daction IA compl\u00e8te.</p>`
          : `<p style="margin:2px 0 8px;font-size:12px;color:#6ee7c8;">\ud83e\udd16 R\u00e9dig\u00e9 par l\u2019IA Gemini : faits Wikip\u00e9dia, plan raisonneur, auto-critique.</p>`;
        aiReviewBox.innerHTML = `<p style="margin:4px 0;font-weight:700;">${escapeAiHtml(draft.titre)}</p><p style="margin:4px 0;color:#b8a6e8;">${escapeAiHtml(draft.sujet)}</p>${engineLine}${blocks.join("")}`;
      };

      const applyAiDraft = (draft) => {
        const titre = String(draft.titre || "").trim().slice(0, 90);
        const sujet = String(draft.sujet || "").trim().slice(0, 160);
        const texte = String(draft.texte || "").trim();
        if (!titre || !sujet || !texte) return false;
        document.getElementById("a-titre").value = titre;
        document.getElementById("a-sujet").value = sujet;
        document.getElementById("a-texte").value = aiTextForPost(texte);
        const cleanTags = [...new Set((Array.isArray(draft.tags) ? draft.tags : [])
          .map((tag) => normalizeTag(tag))
          .filter(Boolean))].slice(0, 5);
        if (!cleanTags.length) cleanTags.push("Club");
        state.draftTags.clear();
        for (const tag of cleanTags) {
          state.customTagPool.add(tag);
          state.draftTags.add(tag);
        }
        try { localStorage.setItem(CUSTOM_TAG_POOL_KEY, JSON.stringify([...state.customTagPool])); } catch (_) {}
        renderDraftTagPicker();
        renderTagsBar();
        renderActuPreview();
        aiReviewState.draft = { titre, sujet, texte, tags: cleanTags };
        setAiEditStatus("Mise \u00e0 jour du PDF\u2026");
        (async () => {
          const pdfFile = await buildAiPdfFile(titre, sujet, texte, state.profileName, makeAiCoverCanvas(titre, aiReviewState.coverPhoto), state.draftGalleryPhotos);
          if (pdfFile) {
            const attachmentInputElement = document.getElementById("a-attachment");
            if (attachmentInputElement) {
              const transfer = new DataTransfer();
              transfer.items.add(pdfFile);
              attachmentInputElement.files = transfer.files;
              attachmentInputElement.dispatchEvent(new Event("change", { bubbles: true }));
            }
            if (aiReviewState.pdfUrl) { try { URL.revokeObjectURL(aiReviewState.pdfUrl); } catch (_) {} }
            aiReviewState.pdfUrl = URL.createObjectURL(pdfFile);
          }
          renderAiReview();
          setAiEditStatus("Modification appliqu\u00e9e \u2713");
        })();
        return true;
      };

      const btnAiPublishNow = document.getElementById("btn-ai-publish-now");
      if (btnAiPublishNow) {
        btnAiPublishNow.onclick = () => {
          if (!aiReviewState.draft) return;
          setCreateAnnonceOpen(true);
          closeAiAssist();
          document.getElementById("btn-publish-actu").click();
        };
      }
      const btnAiViewPdf = document.getElementById("btn-ai-view-pdf");
      if (btnAiViewPdf) {
        btnAiViewPdf.onclick = () => {
          if (aiReviewState.pdfUrl) window.open(aiReviewState.pdfUrl, "_blank");
          else setAiEditStatus("Le PDF n\u2019est pas encore pr\u00eat.", "err");
        };
      }
      const btnAiToggleEdit = document.getElementById("btn-ai-toggle-edit");
      if (btnAiToggleEdit && aiEditArea) {
        btnAiToggleEdit.onclick = () => {
          aiEditArea.hidden = !aiEditArea.hidden;
        };
      }
      const btnAiApplyEdit = document.getElementById("btn-ai-apply-edit");
      if (btnAiApplyEdit) {
        btnAiApplyEdit.onclick = async () => {
          const draft = aiReviewState.draft;
          const instruction = aiEditInstruction ? String(aiEditInstruction.value || "").trim() : "";
          if (!draft) return;
          if (!instruction) {
            setAiEditStatus("Dites ce que vous voulez changer (ex. \u00ab plus court \u00bb, \u00ab enl\u00e8ve le paragraphe sur le LiDAR \u00bb).", "err");
            return;
          }
          btnAiApplyEdit.disabled = true;
          setAiEditStatus("L\u2019IA r\u00e9vise l\u2019article en profondeur\u2026");
          const apiKey = aiKeyInput ? sanitizeAiKey(aiKeyInput.value) : "";
          let revised = null;
          let revisedByAi = false;
          let reviseError = "";
          if (apiKey) {
            try {
              revised = await callMistralRevise(apiKey, draft, instruction);
              revisedByAi = true;
            } catch (error) {
              reviseError = aiFriendlyError(error?.message || error);
              console.warn("R\u00e9vision IA indisponible, r\u00e9vision locale :", error);
            }
          }
          if (!revised) revised = reviseLocalDraft(draft, instruction);
          revised = sanitizeAiDraft(revised, aiReviewState.topic || `${draft.titre} ${draft.sujet}`);
          if (revisedByAi) {
            const qualityNotes = aiQualityIssues(revised);
            if (qualityNotes.length) {
              setAiEditStatus("Contr\u00f4le qualit\u00e9 de la r\u00e9vision\u2026");
              try {
                const boosted = await callMistralRevise(apiKey, revised, qualityNotes.join(" ; "));
                revised = sanitizeAiDraft(boosted, aiReviewState.topic || `${draft.titre} ${draft.sujet}`);
              } catch (_) {}
            }
          }
          if (applyAiDraft(revised)) {
            if (reviseError) setAiEditStatus(`Modification appliqu\u00e9e par le moteur local (IA indisponible : ${reviseError}).`, "err");
            if (aiEditInstruction) aiEditInstruction.value = "";
          } else {
            setAiEditStatus("La r\u00e9vision a \u00e9chou\u00e9 : r\u00e9essayez avec une autre formulation.", "err");
          }
          btnAiApplyEdit.disabled = false;
        };
      }

      if (aiPanel && aiGenerateButton && aiTopicInput) {
        aiGenerateButton.addEventListener("click", async () => {
          const topic = String(aiTopicInput.value || "").trim();
          if (!topic) { setAiStatus("D\u00e9crivez d\u2019abord le contenu de l\u2019annonce.", "err"); return; }
          if (!isValidMemberName(state.profileName) || state.profileName === "Membre") {
            setAiStatus("Enregistrez d\u2019abord votre pseudo dans votre profil (colonne de gauche).", "err");
            return;
          }
          aiGenerateButton.disabled = true;
          let aiTicker = null;
          const startAiTicker = () => {
            const startedAt = Date.now();
            let currentLabel = "R\u00e9daction de l\u2019annonce en cours\u2026";
            setAiStatus(currentLabel);
            aiTicker = setInterval(() => {
              setAiStatus(`${currentLabel} (${Math.round((Date.now() - startedAt) / 1000)} s)`);
            }, 1000);
            return (label) => { currentLabel = label; };
          };
          const stopAiTicker = () => { if (aiTicker) { clearInterval(aiTicker); aiTicker = null; } };
          let tickStep = startAiTicker();
          let draft = null;
          let usedMistral = false;
          let mistralError = "";
          const apiKey = aiKeyInput ? sanitizeAiKey(aiKeyInput.value) : "";
          let photosPromise = null;
          const startPhotoSearch = (pass2Draft) => {
            const aiImageWords = [...new Set((Array.isArray(pass2Draft.image_mots) ? pass2Draft.image_mots : []).map((w) => String(w).trim()).filter(Boolean))];
            const legacyImageWord = String(pass2Draft.image_mot || "").trim();
            const imageKeywords = (aiImageWords.length >= 2
              ? aiImageWords
              : [...new Set([...aiImageWords, ...deriveAiImageKeywords(topic, 3)])]).filter(Boolean).slice(0, 4);
            if (legacyImageWord) imageKeywords.push(legacyImageWord);
            const photoQueries = aiPhotoQueries(imageKeywords.length ? imageKeywords : ["robotique"]);
            const galleryRoom = Math.max(0, MAX_GALLERY_PHOTOS - state.draftGalleryPhotos.length);
            return Promise.all([
              fetchAiCoverPhoto(photoQueries[0]),
              fetchAiGalleryDataUrls(photoQueries.slice(1), galleryRoom)
            ]);
          };
          if (apiKey) {
            try {
              draft = await callMistralDraft(apiKey, topic, (stepLabel) => tickStep(stepLabel), (pass2Draft) => { photosPromise = startPhotoSearch(pass2Draft); });
              usedMistral = true;
            } catch (error) {
              const rawGenError = String(error?.message || error);
              if (/HTTP 429/.test(rawGenError) && (/limit: 0|limit=0/i.test(rawGenError) || /PerDay/i.test(rawGenError))) {
                stopAiTicker();
                try { localStorage.setItem(GEMINI_KEY_STORAGE, apiKey); } catch (_) {}
                const dailyDetail = rawGenError.includes(" : ") ? rawGenError.split(" : ").slice(1).join(" : ") : "";
                mistralError = /limit: 0/i.test(rawGenError)
                  ? `Google n’a activé aucun quota gratuit sur ce projet (limit: 0, problème connu avec les nouvelles clés AQ) — ce n’est pas un épuisement : créez la clé depuis une autre adresse Google, ou liez un compte de facturation sur aistudio.google.com/apikey (détail : ${dailyDetail || "non précisé"})`
                  : `quota journalier du plan gratuit épuisé pour aujourd’hui — le compteur se remet à zéro vers 9 h du matin en France (détail : ${dailyDetail || "non précisé"})`;
              } else if (/HTTP 429/.test(rawGenError)) {
                stopAiTicker();
                for (const quotaWait of [60, 90, 120]) {
                  const quotaTry = quotaWait === 60 ? 1 : quotaWait === 90 ? 2 : 3;
                  for (let quotaRemaining = quotaWait; quotaRemaining > 0; quotaRemaining -= 1) {
                    setAiStatus(`Quota de l’IA momentanément atteint : nouvel essai automatique dans ${quotaRemaining} s… (essai ${quotaTry}/3, votre clé est valide)`);
                    await new Promise((resolve) => setTimeout(resolve, 1000));
                  }
                  setAiStatus(`Nouvel essai de rédaction par l’IA (essai ${quotaTry}/3)…`);
                  tickStep = startAiTicker();
                  try {
                    draft = await callMistralDraft(apiKey, topic, (stepLabel) => tickStep(stepLabel), (pass2Draft) => { photosPromise = startPhotoSearch(pass2Draft); });
                    usedMistral = true;
                    break;
                  } catch (retryError) {
                    const retryRaw = String(retryError?.message || retryError);
                    mistralError = aiFriendlyError(retryRaw);
                    console.warn("IA indisponible après nouvel essai, rédaction locale :", retryError);
                    if (!/HTTP 429/.test(retryRaw) || /limit: 0|limit=0|PerDay/i.test(retryRaw)) break;
                  }
                }
              } else {
                mistralError = aiFriendlyError(rawGenError);
                console.warn("IA indisponible, r\u00e9daction locale :", error);
              }
            }
          }
          stopAiTicker();
          if (!draft) draft = draftLocalAnnouncement(topic);
          draft = sanitizeAiDraft(draft, topic);
          if (usedMistral) {
            const qualityNotes = aiQualityIssues(draft);
            if (qualityNotes.length) {
              setAiStatus("Article \u00e0 renforcer : compl\u00e9tion automatique\u2026");
              try {
                const boosted = await callMistralRevise(apiKey, draft, qualityNotes.join(" ; "));
                draft = sanitizeAiDraft(boosted, topic);
              } catch (_) {}
            }
          }
          const cleanTags = [...new Set((Array.isArray(draft.tags) ? draft.tags : [])
            .map((tag) => normalizeTag(tag))
            .filter(Boolean))].slice(0, 5);
          if (!cleanTags.length) cleanTags.push("Club");
          const titre = String(draft.titre || "").trim().slice(0, 90);
          const sujet = String(draft.sujet || "").trim().slice(0, 160);
          const texte = String(draft.texte || "").trim();
          if (!titre || !sujet) {
            setAiStatus("L\u2019annonce g\u00e9n\u00e9r\u00e9e est incompl\u00e8te : r\u00e9essayez.", "err");
            aiGenerateButton.disabled = false;
            return;
          }

          document.getElementById("a-membre").value = state.profileName;
          document.getElementById("a-titre").value = titre;
          document.getElementById("a-sujet").value = sujet;
          document.getElementById("a-texte").value = aiTextForPost(texte);
          const aiDateInput = document.getElementById("a-date");
          if (aiDateInput) aiDateInput.value = getLocalToday();
          state.draftTags.clear();
          for (const tag of cleanTags) {
            state.customTagPool.add(tag);
            state.draftTags.add(tag);
          }
          try { localStorage.setItem(CUSTOM_TAG_POOL_KEY, JSON.stringify([...state.customTagPool])); } catch (_) {}
          renderDraftTagPicker();
          renderTagsBar();
          renderActuPreview();

          setAiStatus("Recherche des photos illustrant le th\u00e8me\u2026");
          const [coverPhoto, galleryPhotos] = await (photosPromise || startPhotoSearch(draft));
          const coverFile = await makeAiCoverFile(titre, coverPhoto);
          if (coverFile) {
            const coverInputElement = document.getElementById("a-cover");
            if (coverInputElement) {
              const transfer = new DataTransfer();
              transfer.items.add(coverFile);
              coverInputElement.files = transfer.files;
              coverInputElement.dispatchEvent(new Event("change", { bubbles: true }));
              await new Promise((resolve) => setTimeout(resolve, 1200));
            }
          }
          if (galleryPhotos.length) {
            state.draftGalleryPhotos.push(...galleryPhotos);
            updateGalleryLabel();
            renderActuPreview();
          }
          setAiStatus("Pr\u00e9paration de l\u2019article en PDF\u2026");
          const aiPdfFile = await buildAiPdfFile(titre, sujet, texte, state.profileName, makeAiCoverCanvas(titre, coverPhoto), galleryPhotos);
          if (aiPdfFile) {
            const attachmentInputElement = document.getElementById("a-attachment");
            if (attachmentInputElement) {
              const attachmentTransfer = new DataTransfer();
              attachmentTransfer.items.add(aiPdfFile);
              attachmentInputElement.files = attachmentTransfer.files;
              attachmentInputElement.dispatchEvent(new Event("change", { bubbles: true }));
              await new Promise((resolve) => setTimeout(resolve, 800));
            }
          }

          aiReviewState.engine = usedMistral ? aiProvider() : "local";
          aiReviewState.draft = { titre, sujet, texte, tags: cleanTags };
          aiReviewState.topic = topic;
          aiReviewState.coverPhoto = coverPhoto;
          if (aiReviewState.pdfUrl) { try { URL.revokeObjectURL(aiReviewState.pdfUrl); } catch (_) {} }
          aiReviewState.pdfUrl = aiPdfFile ? URL.createObjectURL(aiPdfFile) : "";
          aiGenerateButton.disabled = false;
          renderAiReview();
          setAiStatus(usedMistral
            ? "Article pr\u00eat (r\u00e9dig\u00e9 par l\u2019IA Gemini) : v\u00e9rifiez-le ci-dessous, puis publiez ou demandez une modification."
            : apiKey
              ? /aucun quota gratuit/i.test(mistralError || "")
                ? `Article prêt (moteur local — Google n’a activé aucun quota gratuit sur ce projet, ce n’est pas un épuisement) : créez la clé depuis une autre adresse Google, ou liez un compte de facturation sur aistudio.google.com/apikey pour activer les quotas gratuits.`
              : /journalier/i.test(mistralError || "")
                ? `Article prêt (moteur local — quota journalier gratuit de l’IA épuisé, votre clé est valide). Le compteur se remet à zéro vers 9 h du matin en France (minuit heure du Pacifique). Astuce : une nouvelle clé dans le MÊME projet partage le même quota — créez-la dans un NOUVEAU projet sur aistudio.google.com/apikey. Détail : ${mistralError}.`
                : /quota/i.test(mistralError || "")
                ? `Article prêt (moteur local — quota de l’IA momentanément atteint, votre clé est valide) : relancez la génération dans une minute pour la rédaction IA complète. (${mistralError})`
                : `Article pr\u00eat (moteur local \u2014 IA indisponible : ${mistralError || "erreur inconnue"}). V\u00e9rifiez la cl\u00e9 \u00e0 l\u2019\u00e9tape 2 ci-dessus puis relancez.`
              : "Article pr\u00eat (moteur local simple). Ajoutez une cl\u00e9 Gemini gratuite \u00e0 l\u2019\u00e9tape 2 ci-dessus pour une r\u00e9daction par l\u2019IA, bien plus riche.");
          if (usedMistral) aiTopicInput.value = "";
        });
      }

      document.getElementById("btn-create-actu").onclick = () => {
        const panel = document.getElementById("create-actu-panel");
        setCreateAnnonceOpen(!panel.classList.contains("open"));
      };

      const closeAnnonceStudio = () => {
        setCreateAnnonceOpen(false);
        const createBtn = document.getElementById("btn-create-actu");
        if (createBtn) createBtn.focus();
      };

      document.getElementById("btn-close-annonce-top").onclick = closeAnnonceStudio;
      document.getElementById("btn-close-annonce-bottom").onclick = closeAnnonceStudio;

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (state.membersDropdownOpen) {
            setMembersDropdownOpen(false);
            return;
          }
          const createPanel = document.getElementById("create-actu-panel");
          if (createPanel && createPanel.classList.contains("open")) {
            closeAnnonceStudio();
          }
        }
      });

      document.getElementById("btn-settings-close").onclick = () => setSettingsOpen(false);
      document.getElementById("btn-settings").onclick = () => {
        const panel = document.getElementById("settings-panel");
        setSettingsOpen(!panel.classList.contains("open"));
      };

      const publishButton = document.getElementById("btn-publish-actu");
      let publicationInProgress = false;
      const publishActu = async () => {
        const membreRes = formatReadableLine(document.getElementById("a-membre").value);
        const membre = membreRes.text;
        if (!isValidMemberName(membre)) {
          fb.className = "create-feedback err";
          fb.textContent = "Choisis un pseudo valide dans ton profil avant de publier.";
          return;
        }
        if (!state.editingPostId && (!state.profileName || membre.toLowerCase() !== state.profileName.toLowerCase())) {
          fb.className = "create-feedback err";
          fb.textContent = "Publie l’annonce sous le pseudo enregistré dans ton profil.";
          return;
        }
        const date = document.getElementById("a-date").value || getLocalToday();
        const titreRes = formatReadableLine(document.getElementById("a-titre").value, { isTitleOrSubject: true });
        const titre = titreRes.text;
        const sujetRes = formatReadableLine(document.getElementById("a-sujet").value, { isTitleOrSubject: true });
        const sujet = sujetRes.text;
        const texte = String(document.getElementById("a-texte").value || "").trim();
        const eventDate = String(document.getElementById("a-event-date")?.value || "").trim();
        const tags = [...state.draftTags];

        const missing = [];
        if (!membre) missing.push("Membre");
        if (!sujet) missing.push("Sujet");
        if (!validTags(tags)) missing.push("1 à 5 tags");
        if (!state.draftCoverFile && !draftCoverDataUrl) missing.push("Photo d’introduction");

        if (missing.length) {
          fb.className = "create-feedback err";
          fb.textContent = `Champs requis manquants : ${missing.join(", ")}.`;
          return;
        }

        if (state.editingPostId) {
          const editIndex = POSTS.findIndex((post) => String(post.id) === String(state.editingPostId));
          if (editIndex < 0) {
            state.editingPostId = null;
            setEditModeUi(null);
            fb.className = "create-feedback err";
            fb.textContent = "L'annonce à modifier n'existe plus.";
            return;
          }
          const original = POSTS[editIndex];
          const [, editCover, editAttachmentDataUrl] = await Promise.all([
            Promise.resolve(original.id),
            draftCoverDataUrl || (state.draftCoverFile ? readFileAsDataUrl(state.draftCoverFile, MAX_COVER_FILE_BYTES) : ""),
            draftAttachmentDataUrl || (state.draftAttachmentFile ? readFileAsDataUrl(state.draftAttachmentFile) : "")
          ]);
          if (!editCover && !original.coverImage) {
            fb.className = "create-feedback err";
            fb.textContent = "Impossible de lire la photo. Choisis une autre image.";
            return;
          }
          const updatedPost = {
            ...original,
            date,
            titre: titre || sujet,
            sujet,
            membre,
            tags,
            texte,
            eventDate,
            photos: [...state.draftGalleryPhotos],
            coverImage: editCover || original.coverImage,
            fichier: editAttachmentDataUrl
              ? {
                nom: state.draftAttachmentFile.name,
                taille: state.draftAttachmentFile.size,
                type: state.draftAttachmentFile.type || "application/octet-stream",
                dataUrl: editAttachmentDataUrl
              }
              : (editAttachmentKept ? original.fichier || "" : "")
          };
          POSTS[editIndex] = updatedPost;
          savePosts(false);
          fb.className = "create-feedback";
          fb.textContent = "Modification enregistrée, mise à jour en cours…";
          let cloudResult;
          if (isAdminMembre()) {
            cloudResult = await cloudUpsertPost(updatedPost);
          } else {
            creatorEditedIds.add(String(updatedPost.id));
            persistCreatorEditedIds();
            cloudResult = { ok: true, localOnly: true };
          }
          state.editingPostId = null;
          setEditModeUi(null);
          clearComposerFields();
          renderFeed();
          renderProfileDeleteSelect();
          renderSidebarLists();
          renderTagsBar();
          if (state.activeMemberPage) renderMemberPage();
          if (cloudResult.ok) {
            state.highlightedPostId = updatedPost.id;
            setCreateAnnonceOpen(false);
            if (cloudResult.localOnly) {
              fb.textContent = "✅ Modification enregistrée sur cet appareil (visible ici ; connecte-toi en admin pour la partager sur le serveur).";
              fb.className = "create-feedback ok";
            } else {
              fb.textContent = "";
              fb.className = "create-feedback";
            }
            renderFeed();
            const target = document.querySelector(`article.post[data-id="${CSS.escape(String(updatedPost.id))}"]`);
            if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
          } else {
            scheduleCloudPostsSync([updatedPost.id]);
            fb.className = "create-feedback err";
            fb.textContent = "Modifications enregistrées sur cet appareil, mais NON partagées : " + cloudResult.message +
              " Une nouvelle tentative sera faite automatiquement.";
          }
          return;
        }

        const identity = getPostDeduplicationIdentity({ date, titre: titre || sujet, sujet, texte });
        const duplicatePost = POSTS.find((post) => getPostDeduplicationIdentity(post) === identity);
        if (duplicatePost) {
          fb.className = "create-feedback err";
          fb.textContent = `Cette annonce existe déjà : ${duplicatePost.titre || duplicatePost.sujet}. Aucune copie n’a été créée.`;
          return;
        }

        const [newId, coverImage, attachmentDataUrl] = await Promise.all([
          createPostId(identity),
          draftCoverDataUrl || (state.draftCoverFile ? readFileAsDataUrl(state.draftCoverFile, MAX_COVER_FILE_BYTES) : ""),
          draftAttachmentDataUrl || (state.draftAttachmentFile ? readFileAsDataUrl(state.draftAttachmentFile) : "")
        ]);
        if (!coverImage) { fb.className = "create-feedback err"; fb.textContent = "Impossible de lire la photo. Choisis une autre image."; return; }
        if (state.draftAttachmentFile && !attachmentDataUrl) {
          fb.className = "create-feedback err";
          fb.textContent = "Impossible de lire le fichier joint. Choisis un autre fichier.";
          return;
        }
        const newPost = {
          id: newId,
          date,
          publishedAt: new Date().toISOString(),
          titre: titre || sujet,
          sujet,
          membre,
          tags,
          texte,
          eventDate,
          photos: [...state.draftGalleryPhotos],
          coverImage,
          fichier: attachmentDataUrl
            ? {
              nom: state.draftAttachmentFile.name,
              taille: state.draftAttachmentFile.size,
              type: state.draftAttachmentFile.type || "application/octet-stream",
              dataUrl: attachmentDataUrl
            }
            : "",

          infos: []
        };

        POSTS.unshift(newPost);
        markMyPost(newPost.id);
        state.highlightedPostId = newId;

        // Formulaire et profil conservés jusqu'à la confirmation de réservation du pseudo.
        coverLabel.textContent = "Aucune photo sélectionnée";
        if (state.draftCoverFile) coverLabel.textContent = state.draftCoverFile.name;
        renderFeed();

        const correctedCount = [membreRes, titreRes, sujetRes].filter((r) => r.changed).length;
        fb.className = "create-feedback";
        fb.textContent = "Annonce affichée, partage en cours…";

        // Écriture immédiate : la synchronisation différée n'est utilisée qu'en cas d'échec.
        // Donne au navigateur une image a l'ecran avant la sauvegarde locale ou les requetes reseau.
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const persistPublishedPost = () => savePosts(false);
        if ("requestIdleCallback" in window) requestIdleCallback(persistPublishedPost, { timeout: 900 });
        else setTimeout(persistPublishedPost, 100);
        const cloudResult = await cloudPublishPost(newPost);
        if (!cloudResult.duplicate && !cloudResult.invalidMember) {
          if (!state.profileName || state.profileName === "Membre") {
            state.profileName = membre;
            saveProfile(membre);
          }
          document.getElementById("a-titre").value = "";
          document.getElementById("a-sujet").value = "";
          document.getElementById("a-texte").value = "";
          const eventDateInput = document.getElementById("a-event-date");
          if (eventDateInput) eventDateInput.value = "";
          coverInput.value = "";
          state.draftCoverFile = null;
          draftCoverDataUrl = "";
          coverLabel.textContent = "";
          clearCoverBtn.hidden = true;
          clearDraftGalleryPhotos();
          clearDraftAttachment();
          state.draftTags.clear();
          renderDraftTagPicker();
          renderProfileDeleteSelect();
          renderMembersDropdown();
          renderSidebarLists();
          renderTagsBar();
          renderFeed();
          if (state.activeMemberPage) renderMemberPage();
          renderActuPreview();
        }
        if (cloudResult.ok) {
          pendingSyncIds.delete(String(newPost.id));
          persistPendingSyncIds();
          fb.textContent = correctedCount
            ? `Annonce publiée et partagée par ${membre} (orthographe et ponctuation corrigées automatiquement).`
            : `Annonce publiée et partagée par ${membre}.`;
          fb.className = "create-feedback ok";
          setCreateAnnonceOpen(false);
          const target = document.querySelector(`article.post[data-id="${CSS.escape(String(newPost.id))}"]`);
          if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (cloudResult.duplicate || cloudResult.invalidMember) {
          const duplicateIndex = POSTS.findIndex((post) => String(post.id) === String(newPost.id));
          if (duplicateIndex >= 0) POSTS.splice(duplicateIndex, 1);
          pendingSyncIds.delete(String(newPost.id));
          persistPendingSyncIds();
          if (String(state.highlightedPostId) === String(newPost.id)) state.highlightedPostId = null;
          savePosts(false);
          rerenderAllViews();
          scheduleCloudPostsReload(0);
          fb.className = "create-feedback err";
          fb.textContent = cloudResult.invalidMember
            ? cloudResult.message
            : `${cloudResult.message} L’annonce n’a pas été ajoutée une seconde fois.`;
        } else {
          scheduleCloudPostsSync([newPost.id]);
          fb.className = "create-feedback err";
          fb.textContent = "Annonce affichée sur cet appareil, mais NON partagée : " + cloudResult.message +
            " Une nouvelle tentative sera faite automatiquement.";
        }
      };

      publishButton.onclick = async () => {
        if (publicationInProgress) return;
        publicationInProgress = true;
        publishButton.disabled = true;
        fb.className = "create-feedback";
        fb.textContent = "Publication en cours…";
        try {
          await publishActu();
        } catch (error) {
          console.error("Publication de l'annonce impossible :", error);
          fb.className = "create-feedback err";
          fb.textContent = `Publication impossible : ${error?.message || "Erreur inattendue."}`;
        } finally {
          publicationInProgress = false;
          publishButton.disabled = false;
        }
      };

      document.getElementById("f-mode").onchange = (e) => {
        state.mode = e.target.value;
        renderFeed();
      };

      const searchInput = document.getElementById("f-search");
      const searchClearButton = document.getElementById("btn-search-clear");
      const syncSearchClear = () => { searchClearButton.hidden = !searchInput.value; };
      let searchTimer = null;
      searchInput.addEventListener("input", () => {
        syncSearchClear();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.search = searchInput.value.trim();
          renderFeed();
        }, 180);
      });
      searchClearButton.onclick = () => {
        clearTimeout(searchTimer);
        searchInput.value = "";
        state.search = "";
        syncSearchClear();
        renderFeed();
        searchInput.focus();
      };

      const deleteTagModeButton = document.getElementById("btn-tag-delete-mode");
      const deleteTagConfirmButton = document.getElementById("btn-tag-delete-confirm");
      const deleteTagStatus = document.getElementById("tag-delete-status");
      deleteTagModeButton.onclick = () => {
        state.tagDeletionMode = !state.tagDeletionMode;
        state.tagsToDelete = new Set(state.tagDeletionMode ? [...state.tags] : []);
        deleteTagConfirmButton.hidden = !state.tagDeletionMode || !state.tagsToDelete.size;
        deleteTagModeButton.setAttribute("aria-pressed", String(state.tagDeletionMode));
        deleteTagStatus.textContent = state.tagDeletionMode
          ? (state.tagsToDelete.size ? `${state.tagsToDelete.size} tag(s) pr\u00e9s\u00e9lectionn\u00e9(s) depuis ton filtre actif : coche ceux \u00e0 retirer, puis confirme.` : "Coche un ou plusieurs tags \u00e0 retirer, puis confirme.")
          : "";
        renderTagsBar();
      };
      deleteTagConfirmButton.onclick = () => {
        const tags = [...state.tagsToDelete];
        if (!tags.length || !state.tagDeletionMode) return;
        const label = tags.length === 1 ? `#${tags[0]}` : `${tags.length} tags (${tags.map((t) => `#${t}`).join(", ")})`;
        if (!window.confirm(`Supprimer d\u00e9finitivement ${label} de TA liste de tags ? Chaque membre a sa propre liste sur son appareil, les annonces d\u00e9j\u00e0 publi\u00e9es ne sont pas modifi\u00e9es.`)) return;
        for (const tag of tags) {
          const cleanTag = String(tag || "").trim().toLowerCase().replace(/^#+/, "");
          state.deletedTags.add(cleanTag);
          state.hiddenFilterTags.add(String(tag).trim().toLocaleLowerCase("fr"));
          state.tags.delete(tag);
          for (const existing of [...state.customTagPool]) {
            if (String(existing || "").trim().toLowerCase().replace(/^#+/, "") === cleanTag) state.customTagPool.delete(existing);
          }
        }
        try {
          localStorage.setItem("crof-hidden-filter-tags-v1", JSON.stringify([...state.hiddenFilterTags]));
          localStorage.setItem(DELETED_TAGS_KEY, JSON.stringify([...state.deletedTags]));
          localStorage.setItem(CUSTOM_TAG_POOL_KEY, JSON.stringify([...state.customTagPool]));
        } catch (error) {
          deleteTagStatus.textContent = "Impossible d'enregistrer ce choix sur cet appareil.";
          return;
        }
        state.tagsToDelete = new Set();
        deleteTagConfirmButton.hidden = true;
        deleteTagModeButton.setAttribute("aria-pressed", "false");
        state.tagDeletionMode = false;
        renderTagsBar();
        renderFeed();
        deleteTagStatus.textContent = tags.length === 1
          ? `#${tags[0]} a \u00e9t\u00e9 supprim\u00e9 d\u00e9finitivement de ta liste (les autres membres gardent leurs propres tags). Tu peux le recr\u00e9er quand tu veux.`
          : `${tags.length} tags ont \u00e9t\u00e9 supprim\u00e9s d\u00e9finitivement de ta liste (les autres membres gardent leurs propres tags). Tu peux les recr\u00e9er quand tu veux.`;
      };

      document.getElementById("btn-reset").onclick = () => {
        state.members.clear();
        state.tags.clear();
        state.mode = "any";
        state.highlightedPostId = null;
        state.search = "";
        document.getElementById("f-search").value = "";
        searchClearButton.hidden = true;
        document.getElementById("f-mode").value = "any";
        setMembersDropdownOpen(false);
        renderMembersDropdown();
        renderSidebarLists();
        renderTagsBar();
        renderFeed();
      };

      loadLikes();

      const sharedPostId = new URLSearchParams(location.search).get("post");
      if (sharedPostId) {
        state.highlightedPostId = sharedPostId;
        renderFeed();
        const target = document.querySelector(`article.post[data-id="${CSS.escape(sharedPostId)}"]`);
        if (target) setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "center" }), 200);
      }

      window.addEventListener("beforeunload", revokeAllBlobUrls);
    });
