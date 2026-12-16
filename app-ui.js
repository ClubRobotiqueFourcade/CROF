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
          if (btn.dataset.accTarget === "acc-blogs" && typeof markAllPostsSeen === "function") markAllPostsSeen();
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

      const editHelpPanel = document.getElementById("edit-help-panel");
      const closeEditHelp = () => {
        if (!editHelpPanel) return;
        editHelpPanel.classList.remove("open");
        appShell.classList.remove("help-page-only");
        document.getElementById("btn-edit-help").setAttribute("aria-expanded", "false");
      };
      document.getElementById("btn-edit-help").onclick = () => {
        closeAnnonceHelp();
        closeAdminHelp();
        closeAiAssist();
        editHelpPanel.classList.add("open");
        appShell.classList.add("help-page-only");
        document.getElementById("btn-edit-help").setAttribute("aria-expanded", "true");
        window.scrollTo({ top: 0, behavior: "instant" });
      };
      document.getElementById("btn-close-edit-help").onclick = closeEditHelp;

      const aiPanel = document.getElementById("ai-assist-panel");
      const aiTopicInput = document.getElementById("ai-topic");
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
        closeEditHelp();
        aiPanel.classList.add("open");
        appShell.classList.add("help-page-only");
        document.getElementById("btn-ai-assist").setAttribute("aria-expanded", "true");
        window.scrollTo({ top: 0, behavior: "instant" });
      };
      document.getElementById("btn-close-ai-assist").onclick = closeAiAssist;

      const aiKeyInput = document.getElementById("ai-api-key");
      const aiKeyStatus = document.getElementById("ai-key-status");
      const btnAiKeyTest = document.getElementById("btn-ai-key-test");
      const btnAiKeyClear = document.getElementById("btn-ai-key-clear");
      const renderAiKeyStatus = () => {
        if (!aiKeyStatus) return;
        const saved = String(aiKeyInput?.value || "").trim();
        aiKeyStatus.textContent = saved
          ? "\u2705 Cl\u00e9 Gemini enregistr\u00e9e sur cet appareil : les articles seront r\u00e9dig\u00e9s par l'IA Gemini."
          : "\u26a0\ufe0f Aucune cl\u00e9 : la r\u00e9daction utilise le moteur local simple du site.";
      };
      if (aiKeyInput) {
        try { aiKeyInput.value = geminiGetKey(); } catch (_) {}
        renderAiKeyStatus();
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
      }
      if (btnAiKeyTest) {
        btnAiKeyTest.addEventListener("click", async () => {
          const key = extractGeminiKey(aiKeyInput?.value);
          if (!key) {
            autoClearStatus(aiKeyStatus, "err", "\u26a0\ufe0f Collez d'abord votre cl\u00e9 dans le champ ci-dessus.");
            return;
          }
          if (key.length < 20) {
            autoClearStatus(aiKeyStatus, "err", `\u274c La cl\u00e9 coll\u00e9e para\u00eet tronqu\u00e9e (${key.length} caract\u00e8res) : utilisez le bouton Copier dans API Keys et recollez-la enti\u00e8rement.`);
            return;
          }
          if (!/^AIza/.test(key) && !/^AQ\.Ab/.test(key)) {
            autoClearStatus(aiKeyStatus, "err", `\u274c Ce texte (${key.slice(0, 6)}\u2026${key.slice(-4)}, ${key.length} caract\u00e8res) n'est pas une cl\u00e9 Gemini : elle doit commencer par \u00ab AIza \u00bb (ancien format) ou \u00ab AQ.Ab \u00bb (nouveau format Google). Effacez le champ avec \u00ab Effacer \u00bb, puis recopiez la cl\u00e9 depuis aistudio.google.com/apikey avec le bouton Copier.`);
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
            renderAiKeyStatus();
            autoClearStatus(aiKeyStatus, "ok", `\u2705 Cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} valide : g\u00e9n\u00e9ration test\u00e9e avec \u00ab ${geminiTested} \u00bb (${listedCount} mod\u00e8le(s) list\u00e9(s)). Enregistr\u00e9e sur cet appareil.`);
          } catch (error) {
            const rawText = String(error?.message || error);
            const reason = aiFriendlyError(rawText);
            if (/HTTP 429/.test(rawText)) {
              try { localStorage.setItem(GEMINI_KEY_STORAGE, key); } catch (_) {}
              autoClearStatus(aiKeyStatus, "ok", /limit: 0/i.test(rawText)
                ? `\u26a0\ufe0f Cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} accept\u00e9e par Google MAIS aucun quota gratuit n'est activ\u00e9 sur ce projet (limit: 0, probl\u00e8me connu avec les nouvelles cl\u00e9s AQ) : essayez de cr\u00e9er la cl\u00e9 depuis une autre adresse Google, ou liez un compte de facturation. Cl\u00e9 enregistr\u00e9e sur cet appareil.`
                : `\u2705 Cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} accept\u00e9e par Google : quota momentan\u00e9ment atteint (plan gratuit). Attendez une minute puis lancez votre g\u00e9n\u00e9ration, elle fonctionnera. Cl\u00e9 enregistr\u00e9e sur cet appareil.`);
            } else if (/HTTP 5\d\d|high demand|overloaded/i.test(rawText)) {
              try { localStorage.setItem(GEMINI_KEY_STORAGE, key); } catch (_) {}
              renderAiKeyStatus();
              autoClearStatus(aiKeyStatus, "ok", `\u2705 Cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} accept\u00e9e par Google : les serveurs de l'IA sont momentan\u00e9ment surcharg\u00e9s (demande tr\u00e8s forte, c'est temporaire). Cl\u00e9 enregistr\u00e9e sur cet appareil : r\u00e9essaie la g\u00e9n\u00e9ration dans quelques minutes.`);
            } else if (/API key not valid/i.test(rawText)) {
              autoClearStatus(aiKeyStatus, "err", `\u274c Test \u00e9chou\u00e9 avec la cl\u00e9 ${key.slice(0, 6)}\u2026${key.slice(-4)} : ${reason}. Si vous venez de cr\u00e9er une nouvelle cl\u00e9, ce champ contenait s\u00fbrement encore l'ancienne : cliquez \u00ab Effacer \u00bb, collez la nouvelle cl\u00e9 puis re-testez.`);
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
        const engineLine = `<p style="margin:2px 0 8px;font-size:12px;color:#f0b429;">\ud83e\udd16 ${aiReviewState.engine === "gemini" ? "R\u00e9dig\u00e9 par l'IA Gemini (votre cl\u00e9 API)." : "R\u00e9dig\u00e9 par le moteur local du site."}</p>`;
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
          const reviseGeminiKey = typeof geminiGetKey === "function" ? geminiGetKey() : "";
          if (reviseGeminiKey) {
            try {
              revised = await callGeminiRevise(reviseGeminiKey, draft, instruction, (delay, attempt, total) => setAiEditStatus(`Serveurs de l'IA surcharg\u00e9s : nouvel essai automatique dans ${Math.round(delay / 1000)} s (essai ${attempt} sur ${total})\u2026`));
              revised = sanitizeAiDraft(revised, aiReviewState.topic || `${draft.titre} ${draft.sujet}`);
              if (!String(revised.titre || "").trim() || !String(revised.texte || "").trim()) revised = null;
              if (revised) revisedByAi = true;
            } catch (reviseGeminiError) {
              revised = null;
              reviseError = aiFriendlyError(reviseGeminiError?.message || reviseGeminiError);
            }
          }
          if (!revised) revised = reviseLocalDraft(draft, instruction);
          revised = sanitizeAiDraft(revised, aiReviewState.topic || `${draft.titre} ${draft.sujet}`);
          if (applyAiDraft(revised)) {
            if (revisedByAi) setAiEditStatus("Modification appliqu\u00e9e par l'IA Gemini (votre cl\u00e9). \u2713");
            else if (reviseError) setAiEditStatus(`Modification appliqu\u00e9e par le moteur local (Gemini indisponible : ${reviseError}).`, "err");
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
          let aiEngine = "local";
          const geminiKey = typeof geminiGetKey === "function" ? geminiGetKey() : "";
          if (geminiKey) {
            try {
              draft = await callGeminiDraft(geminiKey, extractAiSubject(topic), (label) => setAiStatus(label), (pass2Draft) => {
                if (!photosPromise) photosPromise = startPhotoSearch(pass2Draft);
              });
              draft = sanitizeAiDraft(draft, topic);
              if (!String(draft.titre || "").trim() || !String(draft.texte || "").trim()) draft = null;
              if (draft) aiEngine = "gemini";
            } catch (geminiError) {
              draft = null;
              setAiStatus(`Gemini indisponible (${aiFriendlyError(geminiError?.message || geminiError)}) : rédaction par le moteur local du site…`, "err");
            }
          }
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
          let coverPhoto = null;
          let galleryPhotos = [];
          try {
            const foundPhotos = await (photosPromise || startPhotoSearch(draft));
            coverPhoto = foundPhotos[0] || null;
            galleryPhotos = Array.isArray(foundPhotos[1]) ? foundPhotos[1] : [];
          } catch (photoSearchError) {
            console.warn("Recherche de photos IA impossible :", photoSearchError);
          }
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
          let aiPdfFile = null;
          try {
            aiPdfFile = await buildAiPdfFile(titre, sujet, texte, state.profileName, makeAiCoverCanvas(titre, coverPhoto), galleryPhotos);
          } catch (pdfError) {
            console.warn("PDF IA impossible :", pdfError);
          }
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

          aiReviewState.engine = aiEngine;
          aiReviewState.draft = { titre, sujet, texte, tags: cleanTags };
          aiReviewState.topic = topic;
          aiReviewState.coverPhoto = coverPhoto;
          if (aiReviewState.pdfUrl) { try { URL.revokeObjectURL(aiReviewState.pdfUrl); } catch (_) {} }
          aiReviewState.pdfUrl = aiPdfFile ? URL.createObjectURL(aiPdfFile) : "";
          aiGenerateButton.disabled = false;
          renderAiReview();
          setAiStatus(aiEngine === "gemini"
            ? "Article pr\u00eat (r\u00e9dig\u00e9 par l'IA Gemini avec votre cl\u00e9) : v\u00e9rifiez-le ci-dessous, puis publiez ou demandez une modification."
            : "Article pr\u00eat (r\u00e9dig\u00e9 par le moteur local du site) : v\u00e9rifiez-le ci-dessous, puis publiez ou demandez une modification.");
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

      const saveStatus = document.getElementById("save-status");
      const setSaveStatus = (message, kind = "") => {
        if (!saveStatus) return;
        saveStatus.className = kind ? `field-hint ${kind}` : "field-hint";
        saveStatus.textContent = message;
      };

      document.getElementById("btn-export-posts").onclick = () => {
        try {
          const payload = {
            application: "CROF",
            type: "sauvegarde-annonces",
            version: 1,
            date: new Date().toISOString(),
            nombre: POSTS.length,
            annonces: POSTS
          };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = `crof-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          setSaveStatus(`Sauvegarde t\u00e9l\u00e9charg\u00e9e : ${POSTS.length} annonce(s). Garde le fichier en lieu s\u00fbr.`);
        } catch (exportError) {
          setSaveStatus("Sauvegarde impossible : " + (exportError?.message || "erreur inconnue"), "err");
        }
      };

      const importPostsInput = document.getElementById("import-posts-file");
      document.getElementById("btn-import-posts").onclick = () => {
        if (!isAdminMembre()) {
          setSaveStatus("La restauration est r\u00e9serv\u00e9e \u00e0 l'administrateur connect\u00e9 (colonne de gauche \u2192 \ud83d\udd12 Administration).", "err");
          return;
        }
        importPostsInput.value = "";
        importPostsInput.click();
      };

      importPostsInput.onchange = async () => {
        const file = importPostsInput.files && importPostsInput.files[0];
        if (!file) return;
        let imported = [];
        try {
          const parsed = JSON.parse(await file.text());
          if (Array.isArray(parsed)) imported = parsed;
          else if (Array.isArray(parsed?.annonces)) imported = parsed.annonces;
          else if (Array.isArray(parsed?.posts)) imported = parsed.posts;
        } catch (_) {
          setSaveStatus("Fichier illisible : ce n'est pas une sauvegarde JSON du site.", "err");
          return;
        }
        const valid = imported.filter((p) => p && typeof p === "object" && String(p.id || "").trim() && (p.titre || p.sujet || p.texte));
        if (!valid.length) {
          setSaveStatus("Aucune annonce exploitable dans ce fichier.", "err");
          return;
        }
        if (!window.confirm(`Restaurer ${valid.length} annonce(s) depuis \u00ab ${file.name} \u00bb ?\n\nLes annonces d\u00e9j\u00e0 pr\u00e9sentes seront mises \u00e0 jour avec la version sauvegard\u00e9e.`)) {
          setSaveStatus("Restauration annul\u00e9e.");
          return;
        }
        let added = 0;
        let updated = 0;
        const syncedIds = [];
        for (const p of valid) {
          const id = String(p.id);
          const index = POSTS.findIndex((item) => String(item.id) === id);
          if (index >= 0) {
            if (JSON.stringify(POSTS[index]) === JSON.stringify(p)) continue;
            POSTS[index] = p;
            updated += 1;
          } else {
            POSTS.push(p);
            added += 1;
          }
          syncedIds.push(id);
        }
        sortPostsNewestFirst(POSTS);
        savePosts(false);
        if (syncedIds.length) scheduleCloudPostsSync(syncedIds);
        rerenderAllViews();
        setSaveStatus(`Restauration termin\u00e9e : ${added} nouvelle(s) annonce(s), ${updated} mise(s) \u00e0 jour. Envoi vers le serveur en cours\u2026`);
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
          if (typeof markAllPostsSeen === "function") markAllPostsSeen();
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
