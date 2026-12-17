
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

      container.querySelectorAll(".btn-text-toggle").forEach((toggle) => {
        const body = toggle.previousElementSibling;
        if (!body || !body.matches(".post-body")) return;
        if (!body.classList.contains("expanded")) {
          if (body.scrollHeight > body.clientHeight + 4) {
            toggle.hidden = false;
          } else {
            body.classList.remove("clamped");
            return;
          }
        }
        toggle.onclick = (e) => {
          e.stopPropagation();
          const isExpanded = body.classList.toggle("expanded");
          body.classList.toggle("clamped", !isExpanded);
          toggle.innerHTML = isExpanded ? "R&eacute;duire &uarr;" : "Tout afficher &darr;";
          const id = toggle.dataset.textToggle;
          if (id) {
            if (isExpanded) state.expandedPosts.add(String(id));
            else state.expandedPosts.delete(String(id));
          }
        };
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
    async function fetchDeferredCover(postId) { if (!CLOUD_POSTS_ENABLED) return;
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
          console.warn("La couverture différée n’a pas pu être récupérée :", id, error?.message || "image absente");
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
        console.warn("Photo d’annonce indisponible :", id, error?.message || error);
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
          pendingLikes.delete(id);
          persistPendingLikes();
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

