package com.videoflex.tv;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "VideoFlexNative")
public class VideoFlexNativePlugin extends Plugin {
    private static final Pattern MEDIA_PATH_RE = Pattern.compile("\\.(m3u8|mp4|flv)(\\?|$)", Pattern.CASE_INSENSITIVE);
    private static final Pattern TS_PATH_RE = Pattern.compile("\\.ts(\\?|$)", Pattern.CASE_INSENSITIVE);
    private static final Pattern SEARCH_SKIP_RE = Pattern.compile("\\.(png|jpe?g|webp|gif|svg|woff2?|ttf|otf|mp4|m3u8|flv|ts)(\\?|$)", Pattern.CASE_INSENSITIVE);
    private static final int MAX_SUB_LINES = 16;
    private static final int SUB_LINE_TIMEOUT_MS = 4500;
    private static final int PROBE_CONCURRENCY = 2;

    // 只让隐藏窗口触发媒体请求。原生静音属性必须真正写入，不能用伪造的 getter。
    private static final String MUTE_PROBE_JS =
        "(() => {"
        + "if(window.__vfProbeMuted)return;window.__vfProbeMuted=true;"
        // 探测页和播放器默认共用同源偏好，探测页只在本窗口中保存设置。
        + "try{Object.defineProperty(window,'localStorage',{value:window.sessionStorage})}catch{}"
        + "const media=HTMLMediaElement.prototype;"
        + "const mute=Object.getOwnPropertyDescriptor(media,'muted');"
        + "function silence(el){if(!(el instanceof HTMLMediaElement))return;"
        + "mute.set.call(el,true);el.autoplay=false;"
        + "if(!el.paused)el.pause();}"
        + "Object.defineProperty(media,'muted',{get:mute.get,set(){mute.set.call(this,true)}});"
        + "media.play=function(){silence(this);this.preload='auto';return Promise.resolve()};"
        + "for(const event of ['loadstart','play','playing'])document.addEventListener(event,e=>silence(e.target),true);"
        + "document.querySelectorAll('video,audio').forEach(silence);"
        + "const ctx=window.AudioContext||window.webkitAudioContext;"
        + "if(ctx)ctx.prototype.resume=function(){return this.suspend()};"
        + "})();";

    private static final String UNIFIED_CHROME_CSS_JS =
        "(function(){"
        + "function hideChrome(){"
        + "try{var id='__vf-hide-chrome';var st=document.getElementById(id);"
        + "if(!st){st=document.createElement('style');st.id=id;(document.head||document.documentElement).appendChild(st);}"
        + "st.textContent="
        + "'.art-bottom,.art-controls,.art-mask,.art-info,.art-contextmenus,.art-notice,.art-state,.art-lock,"
        + ".art-layer-lock,.art-layer-cast,.art-layer-mini,.art-layer-top,.art-layer-header,.art-layer-online,"
        + "#film-title,#film-episode,#video-title-info,.art-layer-custom,.online-wrap,.player-features,#player-features,.custom-top-bar,.route-trigger,"
        + ".route-panel,.custom-panel,.react-player-panel-trigger,.line-loading__actions,.watch-together,"
        + "#top-info-layer,.custom-top-left,.custom-top-right,.custom-lock-btn,.custom-cast-btn,#wt-top-btn-wrap,"
        + ".custom-lock-btn *,.custom-cast-btn *,.lock-left,.lock-right,"
        + ".dplayer-controller,.dplayer-controller-mask,.dplayer-menu,.dplayer-notice,.xgplayer-controls,"
        + "[class*=\"online-wrap\"],[class*=\"lock-wrap\"],[class*=\"cast-btn\"],[class*=\"custom-panel-btn\"]"
        + "{opacity:0!important;pointer-events:none!important;visibility:hidden!important;}"
        + "#routes,#route-options,#route-list,.react-player-line-list,.player-drawer,.soplayer-line-host,.movie-player-expanded-panel"
        + "{opacity:0!important;pointer-events:none!important;position:fixed!important;left:-9999px!important;top:-9999px!important;width:0!important;height:0!important;}"
        + ":root,.player-viewport,.player-viewport[data-account-open=\"true\"],.art-video-player,.art-video-player:has(>.player-drawer),.art-video-player[data-soplayer-drawer=\"open\"],.art-video-player[data-soplayer-account=\"true\"]"
        + "{--drawer-size:0px!important;--drawer-height:0px!important;--soplayer-surface-width:100%!important;--soplayer-surface-height:100%!important;--soplayer-surface-right:0px!important;--soplayer-surface-bottom:0px!important;}"
        + ".player-viewport>.player-stage,.player-viewport[data-drawer-open=\"true\"]>.player-stage"
        + "{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;}"
        + ".art-video-player{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;}"
        + ".art-video-player>:is(.art-video,.art-poster,.soplayer-opening-surface,.art-danmuku,.art-danmaku,.art-layers,.art-mask),video"
        + "{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;inset:0!important;}"
        + ".art-danmuku,.art-danmaku{visibility:visible!important;}"
        + "html,body{background:#000!important;overflow:hidden!important;margin:0!important;padding:0!important;}"
        + "video{object-fit:contain!important;}';"
        + "document.querySelectorAll('video').forEach(function(v){v.controls=false;});}catch(x){}}"
        + "hideChrome();"
        + "if(window.__vfBridgeInstalled)return;window.__vfBridgeInstalled=true;"
        + "document.addEventListener('DOMContentLoaded',hideChrome);"
        + "window.addEventListener('load',function(){hideChrome();setTimeout(hideChrome,1200);setTimeout(hideChrome,2800);});"
        + "function pickVideo(){"
        + "var vs=Array.from(document.querySelectorAll('video'));"
        + "var dec=vs.filter(function(v){return v.videoWidth>0&&v.videoHeight>0;});"
        + "dec.sort(function(a,b){return b.videoWidth*b.videoHeight-a.videoWidth*a.videoHeight;});"
        + "return dec[0]||vs[0]||null;}"
        + "function readLocal(){"
        + "var v=pickVideo();if(!v)return null;"
        + "var q=typeof v.getVideoPlaybackQuality==='function'?v.getVideoPlaybackQuality():null;"
        + "return {w:v.videoWidth||0,h:v.videoHeight||0,frames:q?q.totalVideoFrames:0,"
        + "current:isFinite(v.currentTime)?v.currentTime:0,duration:isFinite(v.duration)?v.duration:0,paused:!!v.paused};}"
        + "function execLocal(cmd){"
        + "if(!cmd||!cmd.type)return;"
        + "if(cmd.type==='danmaku'){"
        + "var s=document.getElementById('__vf-danmaku-off');"
        + "if(cmd.on){if(s)s.remove();}else{"
        + "if(!s){s=document.createElement('style');s.id='__vf-danmaku-off';(document.head||document.documentElement).appendChild(s);}"
        + "s.textContent='.art-layer-danmaku,.artplayer-plugin-danmuku,.art-danmuku,.art-danmaku,.dplayer-danmaku,.xgplayer-danmaku,.danmaku,[class*=\"danmaku\"],[class*=\"danmuku\"],[class*=\"barrage\"]{display:none!important;opacity:0!important;visibility:hidden!important;}';}"
        + "return;}"
        + "var v=pickVideo();if(!v)return;"
        + "if(cmd.type==='togglePlay'){if(v.paused)v.play();else v.pause();}"
        + "else if(cmd.type==='seek'&&isFinite(v.duration)&&v.duration>0){v.currentTime=Math.max(0,Math.min(v.duration,cmd.time||0));}"
        + "else if(cmd.type==='seekBy'&&isFinite(v.duration)&&v.duration>0){v.currentTime=Math.max(0,Math.min(v.duration,(v.currentTime||0)+(cmd.delta||0)));}"
        + "}"
        + "function broadcast(cmd){"
        + "try{Array.from(document.querySelectorAll('iframe')).forEach(function(f){try{f.contentWindow&&f.contentWindow.postMessage({__vf:'cmd',cmd:cmd},'*');}catch(e){}});}catch(e){}}"
        + "window.addEventListener('message',function(e){"
        + "var d=e&&e.data;if(!d||typeof d!=='object')return;"
        + "if(d.__vf==='cmd'){execLocal(d.cmd);broadcast(d.cmd);}"
        + "else if(d.__vf==='video'&&window===window.top&&d.info){"
        + "var cur=window.__vfBestVideo;var area=(d.info.w||0)*(d.info.h||0);"
        + "var curArea=cur&&Date.now()-cur.at<2500?(cur.w||0)*(cur.h||0):-1;"
        + "if(!cur||Date.now()-cur.at>=2500||area>=curArea){window.__vfBestVideo={w:d.info.w,h:d.info.h,frames:d.info.frames,current:d.info.current,duration:d.info.duration,paused:d.info.paused,at:Date.now()};}}"
        + "});"
        + "if(window===window.top){"
        + "window.__vfExecCmd=function(cmd){execLocal(cmd);broadcast(cmd);};"
        + "window.__vfReadBestVideo=function(){var loc=readLocal();var rem=window.__vfBestVideo;var remFresh=rem&&Date.now()-rem.at<2500?rem:null;"
        + "if(loc&&loc.w>0&&(!remFresh||loc.w*loc.h>=remFresh.w*remFresh.h))return loc;"
        + "if(remFresh)return {w:remFresh.w,h:remFresh.h,frames:remFresh.frames,current:remFresh.current,duration:remFresh.duration,paused:remFresh.paused};"
        + "return loc;};"
        + "}else{"
        + "setInterval(function(){try{var info=readLocal();if(info&&(info.w>0||info.duration>0))window.top.postMessage({__vf:'video',info:info},'*');}catch(e){}},500);"
        + "}"
        + "})();";

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private FrameLayout hiddenContainer;
    private WebView playerView;
    private boolean playerBoundsFullscreen = true;
    private int playerBoundsTopCss = 0;
    private int playerBoundsHeightCss = 0;
    private final Map<WebView, Runnable> searchCancellations = new HashMap<>();
    private final Handler probeHandler = new Handler(Looper.getMainLooper());
    private PluginCall pendingProbe;
    private final Set<WebView> activeProbeViews = Collections.synchronizedSet(new HashSet<>());
    private AtomicBoolean probeCancelled = new AtomicBoolean(false);
    private int probeRunSeq = 0;

    private void attachHiddenWebView(WebView wv) {
        try {
            if (hiddenContainer == null) {
                hiddenContainer = new FrameLayout(getContext());
                hiddenContainer.setAlpha(0f);
                hiddenContainer.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                hiddenContainer.setFocusable(false);
                hiddenContainer.setFocusableInTouchMode(false);
                ViewGroup parent = (ViewGroup) getBridge().getWebView().getParent();
                if (parent != null) {
                    parent.addView(hiddenContainer, 0, new ViewGroup.LayoutParams(1280, 720));
                    Log.i("VideoFlexNative", "hiddenContainer attached to " + parent.getClass().getSimpleName());
                } else {
                    Log.w("VideoFlexNative", "hiddenContainer parent is null");
                }
            }
            wv.setFocusable(false);
            wv.setFocusableInTouchMode(false);
            hiddenContainer.addView(wv, new FrameLayout.LayoutParams(1280, 720));
        } catch (Exception e) {
            Log.w("VideoFlexNative", "attachHiddenWebView failed: " + e.getMessage());
        }
    }

    private void detachAndDestroy(WebView wv) {
        try {
            wv.stopLoading();
            if (wv.getParent() instanceof ViewGroup) {
                ((ViewGroup) wv.getParent()).removeView(wv);
            }
            wv.destroy();
        } catch (Exception ignored) {}
    }

    private static List<String> toStringList(JSArray arr) {
        List<String> out = new ArrayList<>();
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            String v = arr.optString(i, "").trim().toLowerCase(Locale.ROOT);
            if (!v.isEmpty()) out.add(v);
        }
        return out;
    }

    private static boolean hostMatches(String host, List<String> domains) {
        if (host == null || host.isEmpty()) return false;
        String normalized = host.toLowerCase(Locale.ROOT);
        if (normalized.endsWith(".")) normalized = normalized.substring(0, normalized.length() - 1);
        for (String d : domains) {
            if (normalized.equals(d) || normalized.endsWith("." + d)) return true;
        }
        return false;
    }

    private static WebResourceResponse emptyResponse() {
        return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView(WebView wv, boolean hidden) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(hidden);
        if (hidden && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(wv, MUTE_PROBE_JS, Collections.singleton("*"));
        }
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBlockNetworkImage(hidden);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUserAgentString(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        );
        wv.setDownloadListener((url, ua, cd, mime, len) -> {});
        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                return false;
            }
        });
    }

    private static String unquoteJsResult(String raw) {
        if (raw == null || raw.equals("null") || raw.equals("undefined")) return null;
        try {
            if (raw.startsWith("\"") && raw.endsWith("\"")) {
                return new JSONArray("[" + raw + "]").getString(0);
            }
            return raw;
        } catch (Exception ignored) {
            return raw;
        }
    }

    @PluginMethod
    public void openPlayer(PluginCall call) {
        String url = call.getString("url", "");
        List<String> blocked = toStringList(call.getArray("blocked"));
        List<String> allowedSubHosts = toStringList(call.getArray("allowedSubHosts"));
        boolean noReferer = Boolean.TRUE.equals(call.getBoolean("noReferer", false));
        if (originOf(url) == null) {
            call.reject("Missing URL");
            return;
        }
        String initialOrigin = originOf(url);
        mainHandler.post(() -> {
            if (playerView != null) detachAndDestroy(playerView);
            playerView = new WebView(getContext());
            playerView.setBackgroundColor(Color.BLACK);
            playerView.setFocusable(false);
            playerView.setFocusableInTouchMode(false);
            ViewGroup parent = (ViewGroup) getBridge().getWebView().getParent();
            if (parent != null) {
                int insertIndex = parent.indexOfChild(getBridge().getWebView());
                parent.addView(
                    playerView,
                    Math.max(0, insertIndex),
                    buildPlayerLayoutParams()
                );
                Log.i("VideoFlexNative", "playerView attached at index " + insertIndex + " inside " + parent.getClass().getSimpleName());
            } else {
                Log.w("VideoFlexNative", "playerView parent is null");
            }
            configureWebView(playerView, false);
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addDocumentStartJavaScript(playerView, UNIFIED_CHROME_CSS_JS, Collections.singleton("*"));
            }
            playerView.setVisibility(View.VISIBLE);
            playerView.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri uri = request.getUrl();
                    if (uri != null && hostMatches(uri.getHost(), blocked)) {
                        return emptyResponse();
                    }
                    return null;
                }

                @Override
                public void onPageFinished(WebView view, String finishedUrl) {
                    view.evaluateJavascript(UNIFIED_CHROME_CSS_JS, null);
                    mainHandler.postDelayed(() -> {
                        if (playerView == view && view.getVisibility() == View.VISIBLE) {
                            playerView.evaluateJavascript(UNIFIED_CHROME_CSS_JS, null);
                        }
                    }, 1200);
                    mainHandler.postDelayed(() -> {
                        if (playerView == view && view.getVisibility() == View.VISIBLE) {
                            playerView.evaluateJavascript(UNIFIED_CHROME_CSS_JS, null);
                        }
                    }, 3000);
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (!request.isForMainFrame()) return false;
                    Uri target = request.getUrl();
                    if (target == null) return true;
                    String scheme = target.getScheme();
                    if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) return true;
                    String targetOrigin = originOf(target.toString());
                    if (initialOrigin != null && initialOrigin.equals(targetOrigin)) return false;
                    return !hostMatches(target.getHost(), allowedSubHosts);
                }
            });
            Map<String, String> headers = new HashMap<>();
            if (noReferer) headers.put("Referer", "");
            playerView.loadUrl(url, headers);
            call.resolve();
        });
    }

    private ViewGroup.MarginLayoutParams buildPlayerLayoutParams() {
        if (playerBoundsFullscreen || playerBoundsHeightCss <= 0) {
            ViewGroup.MarginLayoutParams lp = new ViewGroup.MarginLayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            );
            lp.topMargin = 0;
            return lp;
        }
        float density = getContext().getResources().getDisplayMetrics().density;
        int topPx = Math.max(0, Math.round(playerBoundsTopCss * density));
        int heightPx = Math.max(1, Math.round(playerBoundsHeightCss * density));
        ViewGroup.MarginLayoutParams lp = new ViewGroup.MarginLayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            heightPx
        );
        lp.topMargin = topPx;
        return lp;
    }

    private void applyPlayerBounds() {
        if (playerView == null) return;
        ViewGroup.LayoutParams existing = playerView.getLayoutParams();
        ViewGroup.MarginLayoutParams target = buildPlayerLayoutParams();
        if (existing instanceof ViewGroup.MarginLayoutParams) {
            ViewGroup.MarginLayoutParams mlp = (ViewGroup.MarginLayoutParams) existing;
            mlp.width = target.width;
            mlp.height = target.height;
            mlp.topMargin = target.topMargin;
            playerView.setLayoutParams(mlp);
        } else {
            playerView.setLayoutParams(target);
        }
    }

    @PluginMethod
    public void setPlayerBounds(PluginCall call) {
        boolean fullscreen = Boolean.TRUE.equals(call.getBoolean("fullscreen", true));
        int top = call.getInt("top", 0);
        int height = call.getInt("height", 0);
        mainHandler.post(() -> {
            playerBoundsFullscreen = fullscreen;
            playerBoundsTopCss = Math.max(0, top);
            playerBoundsHeightCss = Math.max(0, height);
            applyPlayerBounds();
            call.resolve();
        });
    }

    @PluginMethod
    public void setFullscreen(PluginCall call) {
        boolean fullscreen = Boolean.TRUE.equals(call.getBoolean("fullscreen", false));
        mainHandler.post(() -> {
            if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).setPhoneFullscreen(fullscreen);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void closePlayer(PluginCall call) {
        mainHandler.post(() -> {
            playerBoundsFullscreen = true;
            playerBoundsTopCss = 0;
            playerBoundsHeightCss = 0;
            if (playerView != null) {
                WebView old = playerView;
                playerView = null;
                detachAndDestroy(old);
            }
            if (!BuildConfig.IS_TV && getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).setPhoneFullscreen(false);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void evalPlayer(PluginCall call) {
        String script = call.getString("script", "");
        mainHandler.post(() -> {
            if (playerView == null || playerView.getVisibility() != View.VISIBLE || script.isEmpty()) {
                JSObject res = new JSObject();
                res.put("value", "null");
                call.resolve(res);
                return;
            }
            playerView.evaluateJavascript(script, value -> {
                JSObject res = new JSObject();
                res.put("value", value == null ? "null" : value);
                call.resolve(res);
            });
        });
    }

    @PluginMethod
    public void searchSite(PluginCall call) {
        String siteId = call.getString("siteId", "site");
        String url = call.getString("url", "");
        String script = call.getString("script", "");
        List<String> allowedHosts = toStringList(call.getArray("allowedHosts"));
        List<String> blocked = toStringList(call.getArray("blocked"));
        int timeoutMs = call.getInt("timeoutMs", 18000);
        if (originOf(url) == null || !hostMatches(Uri.parse(url).getHost(), allowedHosts) || script.isEmpty()) {
            call.reject("Missing url or script");
            return;
        }
        mainHandler.post(() -> {
            Log.i("VideoFlexNative", "search start [" + siteId + "]");
            WebView wv = new WebView(getContext());
            attachHiddenWebView(wv);
            configureWebView(wv, true);
            AtomicBoolean done = new AtomicBoolean(false);
            Runnable[] pollRef = new Runnable[1];
            long t0 = SystemClock.elapsedRealtime();

            Runnable cleanup = () -> {
                if (pollRef[0] != null) mainHandler.removeCallbacks(pollRef[0]);
                searchCancellations.remove(wv);
                detachAndDestroy(wv);
            };

            Runnable timeoutTask = () -> {
                if (!done.compareAndSet(false, true)) return;
                cleanup.run();
                call.reject("timeout");
            };
            searchCancellations.put(wv, () -> {
                if (!done.compareAndSet(false, true)) return;
                mainHandler.removeCallbacks(timeoutTask);
                cleanup.run();
                call.reject("cancelled");
            });
            mainHandler.postDelayed(timeoutTask, timeoutMs);

            wv.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri uri = request.getUrl();
                    if (uri == null) return null;
                    if (hostMatches(uri.getHost(), blocked)) return emptyResponse();
                    String path = uri.getPath() == null ? "" : uri.getPath();
                    if (SEARCH_SKIP_RE.matcher(path).find()) return emptyResponse();
                    return null;
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (!request.isForMainFrame()) return false;
                    Uri target = request.getUrl();
                    if (target == null) return true;
                    boolean allow = originOf(target.toString()) != null && hostMatches(target.getHost(), allowedHosts);
                    if (!allow) Log.w("VideoFlexNative", "search blocked redirect [" + siteId + "]");
                    return !allow;
                }

                @Override
                public void onPageFinished(WebView view, String finishedUrl) {
                    Log.i("VideoFlexNative", "search pageFinished [" + siteId + "] " + (SystemClock.elapsedRealtime() - t0) + "ms");
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request.isForMainFrame()) {
                        Log.w("VideoFlexNative", "search error [" + siteId + "] code=" + error.getErrorCode() + " desc=" + error.getDescription());
                        if (done.compareAndSet(false, true)) {
                            mainHandler.removeCallbacks(timeoutTask);
                            cleanup.run();
                            call.reject("load error: " + error.getDescription());
                        }
                    }
                }
            });

            pollRef[0] = new Runnable() {
                @Override
                public void run() {
                    if (done.get()) return;
                    wv.evaluateJavascript(script, raw -> {
                        if (done.get()) return;
                        try {
                            String json = unquoteJsResult(raw);
                            if (json != null && json.startsWith("{")) {
                                JSONObject obj = new JSONObject(json);
                                if (obj.optBoolean("ready", false)) {
                                    if (done.compareAndSet(false, true)) {
                                        mainHandler.removeCallbacks(timeoutTask);
                                        JSONArray cards = obj.optJSONArray("cards");
                                        int count = cards != null ? cards.length() : 0;
                                        Log.i("VideoFlexNative", "search ready [" + siteId + "] " + (SystemClock.elapsedRealtime() - t0) + "ms cards=" + count);
                                        cleanup.run();
                                        JSObject ret = new JSObject();
                                        ret.put("cards", cards != null ? cards : new JSONArray());
                                        call.resolve(ret);
                                        return;
                                    }
                                }
                            }
                        } catch (Exception e) {
                            Log.w("VideoFlexNative", "search parse err [" + siteId + "] " + e.getMessage());
                        }
                        mainHandler.postDelayed(this, 400);
                    });
                }
            };
            wv.loadUrl(url);
            mainHandler.postDelayed(pollRef[0], 600);
        });
    }

    @PluginMethod
    public void cancelSearch(PluginCall call) {
        mainHandler.post(() -> {
            cancelSearchViews();
            call.resolve();
        });
    }

    private void cancelSearchViews() {
        for (Runnable cancel : new ArrayList<>(searchCancellations.values())) cancel.run();
    }

    private void emitProgress(String run, String id, JSONObject result, JSONArray subLines) {
        try {
            JSObject wrapper = new JSObject();
            JSONObject payload = new JSONObject();
            payload.put("run", run);
            payload.put("id", id);
            if (result != null) payload.put("result", result);
            if (subLines != null) payload.put("subLines", subLines);
            wrapper.put("data", payload.toString());
            notifyListeners("probeProgress", wrapper);
        } catch (Exception ignored) {}
    }

    private static class AggDef {
        final String listScript;
        final String clickTemplate;

        AggDef(String listScript, String clickTemplate) {
            this.listScript = listScript;
            this.clickTemplate = clickTemplate;
        }
    }

    private static class CandidateTask {
        final String id;
        final String url;
        CandidateTask(String id, String url) {
            this.id = id;
            this.url = url;
        }
    }

    @PluginMethod
    public void probeLines(PluginCall call) {
        String run = call.getString("run", "");
        JSArray candArr = call.getArray("candidates");
        AggDef def = new AggDef(call.getString("listScript", ""), call.getString("clickTemplate", ""));
        List<String> blocked = toStringList(call.getArray("blocked"));
        boolean noReferer = Boolean.TRUE.equals(call.getBoolean("noReferer", false));
        int timeoutMs = call.getInt("timeoutMs", 8000);

        List<CandidateTask> candidates = new ArrayList<>();
        if (candArr != null) {
            for (int i = 0; i < candArr.length(); i++) {
                JSONObject o = candArr.optJSONObject(i);
                if (o != null && originOf(o.optString("url")) != null) {
                    candidates.add(new CandidateTask(o.optString("id"), o.optString("url")));
                }
            }
        }
        mainHandler.post(() -> {
            stopProbe();
            AtomicBoolean cancelled = new AtomicBoolean(false);
            probeCancelled = cancelled;
            int myRun = ++probeRunSeq;

            if (candidates.isEmpty()) {
                call.resolve();
                return;
            }

            List<CandidateTask> queue = Collections.synchronizedList(new ArrayList<>(candidates));
            List<CandidateTask> aggQueue = Collections.synchronizedList(new ArrayList<>());
            AtomicInteger activeWorkers = new AtomicInteger(Math.min(PROBE_CONCURRENCY, candidates.size()));
            pendingProbe = call;
            Runnable complete = () -> {
                if (pendingProbe != call) return;
                pendingProbe = null;
                call.resolve();
            };

            Runnable startPhase2 = () -> {
                if (cancelled.get() || myRun != probeRunSeq || aggQueue.isEmpty()) {
                    complete.run();
                    return;
                }
                int workerCount = Math.min(PROBE_CONCURRENCY, aggQueue.size());
                AtomicInteger p2Workers = new AtomicInteger(workerCount);
                for (int w = 0; w < workerCount; w++) {
                    drainAggWorker(run, aggQueue, def, blocked, noReferer, timeoutMs, cancelled, () -> {
                        if (p2Workers.decrementAndGet() == 0) complete.run();
                    });
                }
            };

            for (int w = 0; w < Math.min(PROBE_CONCURRENCY, candidates.size()); w++) {
                drainParentWorker(run, queue, aggQueue, def, blocked, noReferer, timeoutMs, cancelled, () -> {
                    if (activeWorkers.decrementAndGet() == 0) {
                        startPhase2.run();
                    }
                });
            }
        });
    }

    private void drainParentWorker(
        String run,
        List<CandidateTask> queue,
        List<CandidateTask> aggQueue,
        AggDef def,
        List<String> blocked,
        boolean noReferer,
        int timeoutMs,
        AtomicBoolean cancelled,
        Runnable onDone
    ) {
        if (cancelled.get() || queue.isEmpty()) {
            onDone.run();
            return;
        }
        CandidateTask task = queue.remove(0);
        try {
            emitProgress(run, task.id, new JSONObject().put("status", "checking"), null);
        } catch (Exception ignored) {}

        WebView wv = new WebView(getContext());
        attachHiddenWebView(wv);
        activeProbeViews.add(wv);
        configureWebView(wv, true);
        AtomicBoolean done = new AtomicBoolean(false);
        long start = SystemClock.elapsedRealtime();

        Runnable finish = () -> {
            if (!activeProbeViews.remove(wv)) return;
            detachAndDestroy(wv);
            drainParentWorker(run, queue, aggQueue, def, blocked, noReferer, timeoutMs, cancelled, onDone);
        };

        Runnable timer = () -> {
            if (!cancelled.get() && done.compareAndSet(false, true)) {
                try {
                    emitProgress(run, task.id, new JSONObject().put("status", "timeout"), null);
                } catch (Exception ignored) {}
                if (!"direct".equals(task.id)) aggQueue.add(task);
                finish.run();
            }
        };
        probeHandler.postDelayed(timer, timeoutMs);

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String pageUrl, android.graphics.Bitmap favicon) {
                view.evaluateJavascript(MUTE_PROBE_JS, null);
            }

            @Override
            public void onPageFinished(WebView view, String pageUrl) {
                view.evaluateJavascript(MUTE_PROBE_JS, null);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return null;
                if (hostMatches(uri.getHost(), blocked)) return emptyResponse();
                String path = uri.getPath() == null ? "" : uri.getPath();
                if (TS_PATH_RE.matcher(path).find()) {
                    return emptyResponse();
                }
                if (MEDIA_PATH_RE.matcher(path).find()) {
                    if (!done.get() && !cancelled.get()) {
                        long ms = Math.max(1, SystemClock.elapsedRealtime() - start);
                        probeHandler.post(() -> {
                            if (!cancelled.get() && done.compareAndSet(false, true)) {
                                probeHandler.removeCallbacks(timer);
                                try {
                                    emitProgress(
                                        run,
                                        task.id,
                                        new JSONObject().put("status", "ready").put("ms", ms),
                                        null
                                    );
                                } catch (Exception ignored) {}
                                if (!"direct".equals(task.id)) aggQueue.add(task);
                                finish.run();
                            }
                        });
                    }
                    return emptyResponse();
                }
                return null;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!cancelled.get() && request.isForMainFrame() && done.compareAndSet(false, true)) {
                    probeHandler.removeCallbacks(timer);
                    try {
                        emitProgress(
                            run,
                            task.id,
                            new JSONObject().put("status", "failed").put("reason", "页面加载失败"),
                            null
                        );
                    } catch (Exception ignored) {}
                    finish.run();
                }
            }
        });

        Map<String, String> headers = new HashMap<>();
        if (noReferer) headers.put("Referer", "");
        wv.loadUrl(task.url, headers);
    }

    private void drainAggWorker(
        String run,
        List<CandidateTask> aggQueue,
        AggDef def,
        List<String> blocked,
        boolean noReferer,
        int timeoutMs,
        AtomicBoolean cancelled,
        Runnable onDone
    ) {
        if (cancelled.get() || aggQueue.isEmpty()) {
            onDone.run();
            return;
        }
        CandidateTask task = aggQueue.remove(0);
        WebView wv = new WebView(getContext());
        attachHiddenWebView(wv);
        activeProbeViews.add(wv);
        configureWebView(wv, true);
        long loadStart = SystemClock.elapsedRealtime();
        String[] lastMedia = new String[]{""};
        long[] initialMs = new long[]{-1};
        AtomicBoolean sweeping = new AtomicBoolean(false);
        Runnable[] hitCallback = new Runnable[1];

        Runnable destroyAndNext = () -> {
            if (!activeProbeViews.remove(wv)) return;
            detachAndDestroy(wv);
            drainAggWorker(run, aggQueue, def, blocked, noReferer, timeoutMs, cancelled, onDone);
        };

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String pageUrl, android.graphics.Bitmap favicon) {
                view.evaluateJavascript(MUTE_PROBE_JS, null);
            }

            @Override
            public void onPageFinished(WebView view, String pageUrl) {
                view.evaluateJavascript(MUTE_PROBE_JS, null);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return null;
                if (hostMatches(uri.getHost(), blocked)) return emptyResponse();
                String full = uri.toString();
                String path = uri.getPath() == null ? "" : uri.getPath();
                if (TS_PATH_RE.matcher(path).find()) {
                    return emptyResponse();
                }
                if (MEDIA_PATH_RE.matcher(path).find()) {
                    probeHandler.post(() -> {
                        if (cancelled.get() || !activeProbeViews.contains(wv)) return;
                        if (initialMs[0] < 0) initialMs[0] = Math.max(1, SystemClock.elapsedRealtime() - loadStart);
                        if (full.equals(lastMedia[0])) return;
                        lastMedia[0] = full;
                        if (hitCallback[0] != null) hitCallback[0].run();
                    });
                    return emptyResponse();
                }
                return null;
            }
        });

        long deadline = SystemClock.elapsedRealtime() + timeoutMs;
        String wrappedListScript =
            "(function(){ if (window.__vfListState === 'pending') return 'pending';"
            + " if (typeof window.__vfListData === 'string') { var d = window.__vfListData; window.__vfListData = null; window.__vfListState = null; return d; }"
            + " window.__vfListState = 'pending';"
            + " Promise.resolve(" + def.listScript + ")"
            + "   .then(function(r){ window.__vfListData = JSON.stringify(Array.isArray(r) ? r : []); window.__vfListState = 'done'; })"
            + "   .catch(function(){ window.__vfListData = '[]'; window.__vfListState = 'done'; });"
            + " return 'pending'; })()";
        Runnable[] discoverRef = new Runnable[1];
        discoverRef[0] = () -> {
            if (cancelled.get() || sweeping.get()) {
                if (cancelled.get()) destroyAndNext.run();
                return;
            }
            if (SystemClock.elapsedRealtime() > deadline) {
                destroyAndNext.run();
                return;
            }
            wv.evaluateJavascript(wrappedListScript, raw -> {
                if (cancelled.get() || sweeping.get()) return;
                try {
                    String unquoted = unquoteJsResult(raw);
                    if (unquoted != null && unquoted.startsWith("[")) {
                        JSONArray arr = new JSONArray(unquoted);
                        if (arr.length() > 0 && sweeping.compareAndSet(false, true)) {
                            sweepSubLines(run, task.id, def, wv, arr, lastMedia, initialMs[0], cancelled, hitCallback, destroyAndNext);
                            return;
                        }
                    }
                } catch (Exception ignored) {}
                probeHandler.postDelayed(discoverRef[0], 450);
            });
        };

        Map<String, String> headers = new HashMap<>();
        if (noReferer) headers.put("Referer", "");
        wv.loadUrl(task.url, headers);
        probeHandler.postDelayed(discoverRef[0], 900);
    }

    private void sweepSubLines(
        String run,
        String candidateId,
        AggDef def,
        WebView wv,
        JSONArray discovered,
        String[] lastMedia,
        long initialMs,
        AtomicBoolean cancelled,
        Runnable[] hitCallback,
        Runnable onFinished
    ) {
        try {
            JSONArray subLines = new JSONArray();
            int count = Math.min(MAX_SUB_LINES, discovered.length());
            for (int i = 0; i < count; i++) {
                JSONObject o = discovered.optJSONObject(i);
                if (o == null) continue;
                String id = o.optString("id", "").trim();
                String name = o.optString("name", "").trim();
                boolean active = o.optBoolean("active", false);
                if (id.isEmpty() || name.isEmpty()) continue;
                JSONObject entry = new JSONObject();
                entry.put("id", id);
                entry.put("name", name);
                entry.put("active", active);
                if (active && initialMs > 0) {
                    entry.put("result", new JSONObject().put("status", "ready").put("ms", initialMs));
                } else {
                    entry.put("result", new JSONObject().put("status", "queued"));
                }
                subLines.put(entry);
            }
            emitProgress(run, candidateId, null, subLines);
            stepSubLine(run, candidateId, def, wv, subLines, 0, cancelled, hitCallback, onFinished);
        } catch (Exception ignored) {
            onFinished.run();
        }
    }

    private void stepSubLine(
        String run,
        String candidateId,
        AggDef def,
        WebView wv,
        JSONArray subLines,
        int index,
        AtomicBoolean cancelled,
        Runnable[] hitCallback,
        Runnable onFinished
    ) {
        if (cancelled.get() || index >= subLines.length()) {
            hitCallback[0] = null;
            onFinished.run();
            return;
        }
        try {
            JSONObject item = subLines.getJSONObject(index);
            if ("ready".equals(item.getJSONObject("result").optString("status"))) {
                stepSubLine(run, candidateId, def, wv, subLines, index + 1, cancelled, hitCallback, onFinished);
                return;
            }
            item.put("result", new JSONObject().put("status", "checking"));
            emitProgress(run, candidateId, null, subLines);

            String subId = item.getString("id");
            String escapedId = JSONObject.quote(subId);
            String clickScript = def.clickTemplate.replace("\"__SUB_ID__\"", escapedId);
            String wrappedClickScript = "(function(){ Promise.resolve(" + clickScript + ").catch(function(){}); })()";

            AtomicBoolean done = new AtomicBoolean(false);
            long t0 = SystemClock.elapsedRealtime();

            Runnable timer = () -> {
                if (!cancelled.get() && done.compareAndSet(false, true)) {
                    hitCallback[0] = null;
                    try {
                        item.put("result", new JSONObject().put("status", "timeout"));
                        emitProgress(run, candidateId, null, subLines);
                    } catch (Exception ignored) {}
                    stepSubLine(run, candidateId, def, wv, subLines, index + 1, cancelled, hitCallback, onFinished);
                }
            };
            hitCallback[0] = () -> {
                if (!cancelled.get() && done.compareAndSet(false, true)) {
                    probeHandler.removeCallbacks(timer);
                    hitCallback[0] = null;
                    long ms = Math.max(1, SystemClock.elapsedRealtime() - t0);
                    try {
                        item.put("result", new JSONObject().put("status", "ready").put("ms", ms));
                        emitProgress(run, candidateId, null, subLines);
                    } catch (Exception ignored) {}
                    stepSubLine(run, candidateId, def, wv, subLines, index + 1, cancelled, hitCallback, onFinished);
                }
            };
            probeHandler.postDelayed(timer, SUB_LINE_TIMEOUT_MS);
            wv.evaluateJavascript(wrappedClickScript, ignored -> {});
        } catch (Exception ignored) {
            stepSubLine(run, candidateId, def, wv, subLines, index + 1, cancelled, hitCallback, onFinished);
        }
    }

    @PluginMethod
    public void cancelProbe(PluginCall call) {
        mainHandler.post(() -> {
            stopProbe();
            call.resolve();
        });
    }

    private void stopProbe() {
        probeCancelled.set(true);
        probeHandler.removeCallbacksAndMessages(null);
        List<WebView> copy = new ArrayList<>(activeProbeViews);
        activeProbeViews.clear();
        for (WebView wv : copy) detachAndDestroy(wv);
        if (pendingProbe != null) {
            pendingProbe.resolve();
            pendingProbe = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        cancelSearchViews();
        stopProbe();
        mainHandler.removeCallbacksAndMessages(null);
        if (playerView != null) {
            detachAndDestroy(playerView);
            playerView = null;
        }
        if (hiddenContainer != null && hiddenContainer.getParent() instanceof ViewGroup) {
            ((ViewGroup) hiddenContainer.getParent()).removeView(hiddenContainer);
            hiddenContainer = null;
        }
        super.handleOnDestroy();
    }

    private static String originOf(String raw) {
        try {
            Uri u = Uri.parse(raw);
            String scheme = u.getScheme();
            String host = u.getHost();
            if (!("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))
                || host == null || host.isEmpty() || u.getUserInfo() != null) return null;
            int port = u.getPort();
            return scheme.toLowerCase(Locale.ROOT) + "://" + host.toLowerCase(Locale.ROOT) + (port > 0 ? ":" + port : "");
        } catch (Exception ignored) {
            return null;
        }
    }
}
