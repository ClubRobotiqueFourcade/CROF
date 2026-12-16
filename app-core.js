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
      try {
        const sessionPseudo = String(sessionStorage.getItem("crof_demo_session_v1") || "").trim();
        if (sessionPseudo && isValidMemberName(sessionPseudo)) {
          saveProfile(sessionPseudo);
          markProfileRegistrationPending(sessionPseudo);
          return { name: sessionPseudo };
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
      expandedPosts: new Set(),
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
      return d.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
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
