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
        pushParagraph("## Les r\u00e9flexes qui comptent");
        pushParagraph(aiTipsList(aspects.join(" ") || cleanTopic).map((tip) => `- ${tip}`).join("\n"));
        if (!paragraphs.length) pushParagraph(`Ce qui se passe en r\u00e9sum\u00e9 : ${lcFirst(mainAspect)}. Les prochaines \u00e9tapes seront partag\u00e9es ici au fil des s\u00e9ances, pour ne rien manquer de la vie du club.`);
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

      const AI_MAX_TEXT_CHARS = 1200;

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
        let finalTexte = cleanTexte || fallback.texte;
        if (finalTexte.length > AI_MAX_TEXT_CHARS) {
          const paras = finalTexte.split(/\n\s*\n/);
          let kept = "";
          for (const para of paras) {
            const candidate = kept ? `${kept}\n\n${para}` : para;
            if (candidate.length > AI_MAX_TEXT_CHARS) break;
            kept = candidate;
          }
          if (!kept) {
            kept = paras[0].slice(0, AI_MAX_TEXT_CHARS);
            const lastStop = Math.max(kept.lastIndexOf(". "), kept.lastIndexOf("! "), kept.lastIndexOf("? "));
            if (lastStop > 120) kept = kept.slice(0, lastStop + 1);
          }
          finalTexte = kept;
        }
        return { ...draft, titre, sujet, texte: finalTexte };
      }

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
        const engineLine = `<p style="margin:2px 0 8px;font-size:12px;color:#f0b429;">\ud83e\udd16 R\u00e9dig\u00e9 par le moteur local du site.</p>`;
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
          setAiEditStatus("R\u00e9vision de l\u2019article en cours\u2026");
          let revised = null;
          let revisedByAi = false;
          let reviseError = "";
          if (!revised) revised = reviseLocalDraft(draft, instruction);
          revised = sanitizeAiDraft(revised, aiReviewState.topic || `${draft.titre} ${draft.sujet}`);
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
          stopAiTicker();
          if (!draft) draft = draftLocalAnnouncement(topic);
          draft = sanitizeAiDraft(draft, topic);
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

          aiReviewState.engine = "local";
          aiReviewState.draft = { titre, sujet, texte, tags: cleanTags };
          aiReviewState.topic = topic;
          aiReviewState.coverPhoto = coverPhoto;
          if (aiReviewState.pdfUrl) { try { URL.revokeObjectURL(aiReviewState.pdfUrl); } catch (_) {} }
          aiReviewState.pdfUrl = aiPdfFile ? URL.createObjectURL(aiPdfFile) : "";
          aiGenerateButton.disabled = false;
          renderAiReview();
          setAiStatus("Article pr\u00eat (r\u00e9dig\u00e9 par le moteur local du site) : v\u00e9rifiez-le ci-dessous, puis publiez ou demandez une modification.");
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

      let deferredInstallPrompt = null;
      const installButton = document.getElementById("btn-install-app");
      if (installButton) {
        const installHint = document.getElementById("install-hint");
        const isFirefox = /Firefox\//.test(navigator.userAgent || "");
        if (window.matchMedia("(display-mode: standalone)").matches) {
          installButton.hidden = true;
          if (installHint) installHint.textContent = "Le site est d\u00e9j\u00e0 install\u00e9 comme application.";
        }
        window.addEventListener("beforeinstallprompt", (event) => {
          event.preventDefault();
          deferredInstallPrompt = event;
          installButton.hidden = false;
        });
        installButton.addEventListener("click", async () => {
          if (deferredInstallPrompt) {
            deferredInstallPrompt.prompt();
            try { await deferredInstallPrompt.userChoice; } catch (_) {}
            deferredInstallPrompt = null;
            installButton.hidden = true;
            return;
          }
          if (!installHint) return;
          if (isFirefox) {
            installHint.innerHTML = "<strong>Firefox bloque l'installation automatique.</strong> Fais plut\u00f4t \u00e7a :<br>1. Regarde en haut, tout \u00e0 gauche de l'adresse : il y a un petit cadenas<br>2. Clique dessus sans l\u00e2cher et glisse-le jusqu'au bureau<br>3. L\u00e2che : le raccourci avec l'ic\u00f4ne est cr\u00e9\u00e9<br>Ou ouvre le site avec Chrome ou Edge : installation en 1 clic.";
          } else {
            installHint.innerHTML = "<strong>Ce navigateur ne propose pas l'installation automatique.</strong> Fais plut\u00f4t \u00e7a :<br>1. Glisse l'ic\u00f4ne \u00e0 gauche de l'adresse jusqu'au bureau : le raccourci est cr\u00e9\u00e9<br>Ou ouvre le site avec Chrome ou Edge : installation en 1 clic.";
          }
        });
        window.addEventListener("appinstalled", () => {
          deferredInstallPrompt = null;
          installButton.hidden = true;
        });
      }

      window.addEventListener("beforeunload", revokeAllBlobUrls);
    });
