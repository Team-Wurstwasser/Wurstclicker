(function(App) {
    'use strict';

    let lastSavedSnapshot = null;

    function getSaveData() {
        const currentState = App.getState();
        const factoryData = App.getFactoryData();
        const upgradeData = App.getUpgradeData();
        const rebirthTreeData = App.getRebirthTreeData();
        const visibleUpgrades = App.getVisibleUpgrades();

        return {
            stats: {
                cookies: currentState.cookies,
                rebirthPoints: currentState.rebirthPoints,
                totalRebirths: currentState.totalRebirths,
                lifetimeCookies: currentState.lifetimeCookies,
                lifetimeRebirthPoints: currentState.lifetimeRebirthPoints,
                created: currentState.created.getTime()
            },
            factories: Object.keys(factoryData).reduce((all, key) => {
                if (factoryData[key]) {
                    all[key] = {
                        amount: factoryData[key].amount
                    };
                }
                return all;
            }, {}),
            upgrades: {
                bought: Object.keys(upgradeData).filter(key => upgradeData[key].bought),
                visible: Array.from(visibleUpgrades)
            },
            rebirthTree: {
                bought: Object.keys(rebirthTreeData).filter(key => rebirthTreeData[key].bought)
            }
        };
    }

    function applySaveData(data) {
        if (!data) return;

        try {
            App.setLoadedState(data.stats || {});
            App.loadFactoriesState(data.factories);
            App.loadUpgradesState(
                data.upgrades?.bought || [], 
                data.upgrades?.visible || []
            );
            App.loadRebirthTreeState(data.rebirthTree?.bought || []);

        } catch (e) {
            return;
        }
    }

    const LOCAL_PREFIX = 'wurstclicker_save_';
    const GUEST_KEY = LOCAL_PREFIX + 'guest';
    let lastLocalString = null;
    let localBaseCloud = 0;

    function getLocalKey() {
        const user = App.getCurrentUser();
        if (user) return LOCAL_PREFIX + user.id;
        if (App.isGuest()) return GUEST_KEY;
        return null;
    }

    function readLocal(key) {
        if (!key) return null;
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return null;
            const rec = JSON.parse(raw);
            return rec && rec.data ? rec : null;
        } catch (e) {
            return null;
        }
    }

    function writeLocal(key, rec) {
        if (!key) return;
        try {
            localStorage.setItem(key, JSON.stringify(rec));
        } catch (e) {
        }
    }

    function removeLocal(key) {
        try { localStorage.removeItem(key); } catch (e) {}
    }

    function saveLocal(payload, payloadString) {
        const key = getLocalKey();
        if (!key) return;

        writeLocal(key, {
            v: 1,
            t: Date.now(),
            data: payload,
            dirty: !!App.getCurrentUser() && payloadString !== lastSavedSnapshot,
            baseCloud: localBaseCloud
        });
        lastLocalString = payloadString;
    }

    function markLocalSynced(uploadedString, cloudTime) {
        localBaseCloud = cloudTime || localBaseCloud;
        const key = getLocalKey();
        const rec = readLocal(key) || {
            v: 1,
            t: Date.now(),
            data: JSON.parse(uploadedString),
            dirty: false,
            baseCloud: localBaseCloud
        };

        rec.baseCloud = localBaseCloud;
        if (JSON.stringify(rec.data) === uploadedString) {
            rec.dirty = false;
        }
        writeLocal(key, rec);
    }

    function applyLocalRecord(rec, cloudTime) {
        applySaveData(rec.data);
        if (cloudTime) {
            localBaseCloud = cloudTime;
            App.setLastSave(cloudTime);
        }
        lastLocalString = JSON.stringify(getSaveData());
        App.updateUI();
    }

    function preferLocal(local, cloud, cloudTime) {
        if (cloudTime <= (local.baseCloud || 0)) return true;

        try {
            const localCookies = new Decimal(local.data?.stats?.lifetimeCookies || 0);
            const cloudCookies = new Decimal(cloud.save_data?.stats?.lifetimeCookies || 0);
            return localCookies.gt(cloudCookies);
        } catch (e) {
            return false;
        }
    }


    function uploadSave(payload, payloadString) {
        return supabaseClient
            .from('game_saves')
            .upsert({
                user_id: App.getCurrentUser().id,
                save_data: payload
            })
            .select('updated_at')
            .single()
            .then(saveResult => {
                if (saveResult.error) {
                    return;
                }

                lastSavedSnapshot = payloadString;

                const cloudTime = saveResult.data?.updated_at
                    ? new Date(saveResult.data.updated_at).getTime()
                    : 0;
                if (cloudTime) {
                    App.setLastSave(cloudTime);
                }
                markLocalSynced(payloadString, cloudTime);
            });
    }

    function saveGameToCloud(payload, payloadString) {
        if (payloadString === lastSavedSnapshot) {
            return;
        }

        supabaseClient
            .from('game_saves')
            .select('updated_at')
            .eq('user_id', App.getCurrentUser().id)
            .maybeSingle()
            .then(result => {
                if (result.error) {
                    return;
                }

                const existing = result.data;
                if (existing?.updated_at) {
                    const remoteTime = new Date(existing.updated_at).getTime();

                    if (App.getLastSave() && remoteTime > App.getLastSave()) {
                        loadGameFromCloud();
                        return;
                    }
                }

                return uploadSave(payload, payloadString);
            })
            .catch(() => {});
    }

    function pushCurrentStateToCloud() {
        const payload = getSaveData();
        return uploadSave(payload, JSON.stringify(payload));
    }

    function loadGameFromCloud() {
        const user = App.getCurrentUser();
        if (!user) return;
        const key = getLocalKey();

        supabaseClient
            .from('game_saves')
            .select('save_data, updated_at')
            .eq('user_id', user.id)
            .maybeSingle()
            .then(result => {
                const cloud = result.data;
                const local = readLocal(key);

                if (result.error) {
                    if (local && isSaveEmpty()) {
                        applyLocalRecord(local, local.baseCloud || 0);
                    }
                    return;
                }

                if (!cloud) {
                    if (local) {
                        applyLocalRecord(local, 0);
                        return pushCurrentStateToCloud();
                    }

                    const guest = readLocal(GUEST_KEY);
                    if (guest && isSaveEmpty()) {
                        applyLocalRecord(guest, 0);
                        removeLocal(GUEST_KEY);
                        return pushCurrentStateToCloud();
                    }
                    return;
                }

                const cloudTime = new Date(cloud.updated_at).getTime();

                if (local && local.dirty && preferLocal(local, cloud, cloudTime)) {
                    applyLocalRecord(local, cloudTime);
                    return pushCurrentStateToCloud();
                }

                applySaveData(cloud.save_data);

                const payload = getSaveData();
                const payloadString = JSON.stringify(payload);
                lastSavedSnapshot = payloadString;
                lastLocalString = payloadString;
                localBaseCloud = cloudTime;
                App.setLastSave(cloudTime);

                writeLocal(key, {
                    v: 1,
                    t: Date.now(),
                    data: payload,
                    dirty: false,
                    baseCloud: cloudTime
                });

                App.updateUI();
            })
            .catch(() => {});
    }

    function loadGameFromLocal() {
        const rec = readLocal(GUEST_KEY);
        if (!rec) return;
        applyLocalRecord(rec, 0);
    }

    function isSaveEmpty() {
        const currentState = App.getState();
        const factoryData = App.getFactoryData();

        const hasNoCookies = currentState.lifetimeCookies.eq(0);
        const hasNoFactory = Object.values(factoryData).every(factory => factory.amount.eq(0));
        const hasNoRebirth = currentState.lifetimeRebirthPoints.eq(0);

        return hasNoCookies && hasNoFactory && hasNoRebirth;
    }

    App.saveGame = function() {
        if (App.isResetting()) return;

        const user = App.getCurrentUser();
        if (!user && !App.isGuest()) return;

        if (isSaveEmpty()) {
            return;
        }

        const payload = getSaveData();
        const payloadString = JSON.stringify(payload);

        if (payloadString !== lastLocalString) {
            saveLocal(payload, payloadString);
        }

        if (user) {
            saveGameToCloud(payload, payloadString);
        }
    };

    App.loadGame = function() {
        if (App.getCurrentUser()) {
            loadGameFromCloud();
        } else if (App.isGuest()) {
            loadGameFromLocal();
        }
    };

    App.resetGame = function() {
        if (confirm("Wirklich alles löschen? Fortschritt geht verloren!")) {
            App.setResetting(true);

            const user = App.getCurrentUser();
            removeLocal(getLocalKey());

            if (user) {
                supabaseClient.from('game_saves').delete().eq('user_id', user.id)
                    .then(() => {
                        location.reload();
                    })
                    .catch(() => {
                        location.reload();
                    });
            } else {
                location.reload();
            }
        }
    };

})(window.GameApp = window.GameApp || {});