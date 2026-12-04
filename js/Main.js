(function() {
    'use strict';

    function loadScript(url) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            script.async = false;
            script.onload = () => resolve(url);
            script.onerror = () => reject(new Error('Fehler beim Laden: ' + url));
            document.head.appendChild(script);
        });
    }

    function setVersionDisplay() {
        const versionEl = document.getElementById('app-version');
        if (versionEl) {
            versionEl.textContent = (window.GameApp && window.GameApp.VERSION) || 'unbekannt';
        }
    }

    async function initGame() {
        try {
            await loadScript('js/Version.js');
            await loadScript('js/Config.js');
            await loadScript('js/SaveSystem.js');
            await loadScript('js/InitMethods.js');
            await loadScript('js/Auth.js');
            await loadScript('js/Leaderboard.js');
            await loadScript('js/GameLogic.js');
            await loadScript('js/UpdateCheck.js');

            window.GameApp.initAll();
            setVersionDisplay();
            window.GameApp.initAuth().then(() => {
                window.GameApp.loadGame();
                window.GameApp.updateUI();
            });

        } catch (e) {
            console.error("Fehler beim Laden: ", e);
        }
    }

    document.addEventListener('dragstart', (e) => {
        if (e.target && e.target.tagName === 'IMG') e.preventDefault();
    });

    initGame();
})();