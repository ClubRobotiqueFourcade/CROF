    function attachmentCacheKey(post) {
      const file = post && typeof post.fichier === "object" ? post.fichier : null;
      const id = String(post?.id || "");
      return `${id}|${String(file?.nom || file?.name || "")}|${Number(file?.taille ?? file?.size ?? 0) || 0}`;
    }

    async function prefetchPostAttachments() {
      if (!CLOUD_POSTS_ENABLED || attachmentPrefetchInFlight) return;
      attachmentPrefetchInFlight = true;
      try {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        for (const post of POSTS) {
          const postId = String(post.id || "");
          if (!postId) continue;
          const cacheKey = attachmentCacheKey(post);
          if (attachmentUrlCache.has(cacheKey)) continue;
          const info = getPostFileInfo(post);
          if (!info.name || info.href) continue;
          try {
            const { data, error } = await supabaseClient.rpc("get_post_attachment", { p_post_id: postId });
            if (error) continue;
            const attachment = typeof data === "string" ? JSON.parse(data) : data;
            const href = attachment?.dataUrl || attachment?.href || attachment?.url || "";
            if (href && href.startsWith("data:")) {
              cacheAttachmentUrl(cacheKey, URL.createObjectURL(dataUrlToBlob(href)));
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
      const cachedUrl = attachmentUrlCache.get(attachmentCacheKey(post));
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
          cacheAttachmentUrl(attachmentCacheKey(post), fileUrl);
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
      const selectedForConfirm = POSTS.find((post) => String(post.id) === id);
      if (selectedForConfirm && !window.confirm(`Supprimer d\u00e9finitivement \u00ab ${selectedForConfirm.titre || selectedForConfirm.sujet || "#" + selectedForConfirm.id} \u00bb ? Cette action est irr\u00e9versible.`)) return;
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
