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

    const NEW_POSTS_SEEN_KEY = "crf_last_seen_posts_v1";

    function getLastSeenPostsTimestamp() {
      try {
        const value = Number(localStorage.getItem(NEW_POSTS_SEEN_KEY));
        return Number.isFinite(value) && value > 0 ? value : 0;
      } catch {
        return 0;
      }
    }

    function updateNewPostsBadge() {
      const badge = document.getElementById("side-new-posts-badge");
      if (!badge) return;
      let seen = getLastSeenPostsTimestamp();
      if (!seen) {
        seen = Date.now();
        try { localStorage.setItem(NEW_POSTS_SEEN_KEY, String(seen)); } catch {}
      }
      const newCount = POSTS.filter((post) => getPostPublishedTimestamp(post) > seen).length;
      badge.hidden = newCount === 0;
      if (newCount) badge.textContent = newCount > 9 ? "9+" : String(newCount);
    }

    function markAllPostsSeen() {
      try { localStorage.setItem(NEW_POSTS_SEEN_KEY, String(Date.now())); } catch {}
      updateNewPostsBadge();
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
      updateNewPostsBadge();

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
