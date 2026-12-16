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

    function postBodyHTML(p) {
      const expanded = state.expandedPosts.has(String(p.id));
      const cls = expanded ? "post-body expanded" : "post-body clamped";
      const label = expanded ? "R&eacute;duire &uarr;" : "Tout afficher &darr;";
      return `<p class="${cls}">${esc(p.texte)}</p><button type="button" class="btn-text-toggle" data-text-toggle="${esc(p.id)}"${expanded ? "" : " hidden"}>${label}</button>`;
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
          ${p.texte ? postBodyHTML(p) : ""}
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

