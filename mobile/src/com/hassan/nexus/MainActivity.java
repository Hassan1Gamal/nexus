package com.hassan.nexus;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends Activity {

    private static final String PREFS_NAME = "nexus_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String DEFAULT_SERVER_URL = "http://YOUR_PC_IP:3780";
    private static final String DEFAULT_RUSTDESK_SERVER = "YOUR_RUSTDESK_SERVER_IP";
    private static final String DEFAULT_RUSTDESK_KEY = "";
    private static final String DEFAULT_UNATTENDED_PASSWORD = "";
    private static final String RUSTDESK_PACKAGE = "com.carriez.flutter_hbb";
    private static final String RUSTDESK_APK_PATH = "/api/android/rustdesk-apk";
    private static final String APP_VERSION = "1.0.0";
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;

    private static final int COLOR_OBSIDIAN = Color.parseColor("#0A0A0C");
    private static final int COLOR_SURFACE = Color.parseColor("#141418");
    private static final int COLOR_BORDER = Color.parseColor("#2A2A34");
    private static final int COLOR_BLUSH = Color.parseColor("#F2B8C6");
    private static final int COLOR_TEXT = Color.parseColor("#F4F4F6");
    private static final int COLOR_MUTED = Color.parseColor("#9A9AA6");

    private WebView webView;
    private View offlineOverlay;
    private TextView offlineUrlText;
    private TextView offlineDetailText;
    private ProgressBar loadingBar;

    private ValueCallback<Uri[]> filePathCallback;
    private boolean mainFrameError = false;
    private String rustdeskServerIp = DEFAULT_RUSTDESK_SERVER;
    private String rustdeskPublicKey = DEFAULT_RUSTDESK_KEY;
    private String unattendedPassword = DEFAULT_UNATTENDED_PASSWORD;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        configureSystemBars();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(COLOR_OBSIDIAN);

        // Respect system bars cleanly on Android 15 edge-to-edge and older versions
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                    v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                } else {
                    v.setPadding(
                            insets.getSystemWindowInsetLeft(),
                            insets.getSystemWindowInsetTop(),
                            insets.getSystemWindowInsetRight(),
                            insets.getSystemWindowInsetBottom()
                    );
                }
                return insets;
            }
        });

        // WebView
        webView = new WebView(this);
        webView.setBackgroundColor(COLOR_OBSIDIAN);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        configureWebView();
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Slim top progress bar
        loadingBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        loadingBar.setMax(100);
        loadingBar.setVisibility(View.GONE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            loadingBar.setProgressTintList(android.content.res.ColorStateList.valueOf(COLOR_BLUSH));
            loadingBar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(COLOR_OBSIDIAN));
        }
        FrameLayout.LayoutParams barParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(2)
        );
        barParams.gravity = Gravity.TOP;
        root.addView(loadingBar, barParams);

        // Obsidian Offline Fallback Overlay
        offlineOverlay = buildOfflineOverlay();
        offlineOverlay.setVisibility(View.GONE);
        root.addView(offlineOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);

        String url = getServerUrl();
        loadNexus(url);
        refreshAndroidConfigAsync(url);
    }

    private void configureSystemBars() {
        Window window = getWindow();
        window.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(COLOR_OBSIDIAN));
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.setStatusBarColor(COLOR_OBSIDIAN);
        window.setNavigationBarColor(COLOR_OBSIDIAN);

        View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        decor.setSystemUiVisibility(flags);
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setSupportZoom(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(settings.getUserAgentString() + " NexusAndroid/" + APP_VERSION);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new NexusJsBridge(), "NexusAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                mainFrameError = false;
                loadingBar.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                loadingBar.setVisibility(View.GONE);
                if (!mainFrameError) {
                    offlineOverlay.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return handleUriNavigation(uri);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    mainFrameError = true;
                    String desc = error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "Unable to reach server";
                    showOfflineOverlay(desc);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                loadingBar.setProgress(newProgress);
                if (newProgress >= 100) {
                    loadingBar.setVisibility(View.GONE);
                }
            }

            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                filePathCallback = callback;

                Intent intent;
                try {
                    intent = params.createIntent();
                } catch (Exception e) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                }

                // Ensure image/file pickers work smoothly on all Android versions
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                String[] acceptTypes = params != null ? params.getAcceptTypes() : null;
                if (acceptTypes != null && acceptTypes.length > 0 && acceptTypes[0] != null && !acceptTypes[0].isEmpty()) {
                    if (acceptTypes.length == 1) {
                        intent.setType(acceptTypes[0]);
                    } else {
                        intent.setType("*/*");
                        intent.putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes);
                    }
                }

                try {
                    startActivityForResult(Intent.createChooser(intent, "Select File"), FILE_CHOOSER_REQUEST_CODE);
                    return true;
                } catch (ActivityNotFoundException e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "No file picker found on device", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(
                    String url,
                    String userAgent,
                    String contentDisposition,
                    String mimeType,
                    long contentLength
            ) {
                handleDownload(url, userAgent, contentDisposition, mimeType);
            }
        });
    }

    private boolean handleUriNavigation(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";

        if ("rustdesk".equals(scheme)) {
            openExternalIntent(new Intent(Intent.ACTION_VIEW, uri), "RustDesk is not installed");
            return true;
        }

        if ("http".equals(scheme) || "https".equals(scheme)) {
            String currentHost = safeHost(getServerUrl());
            String targetHost = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
            if (!currentHost.isEmpty() && targetHost.equals(currentHost)) {
                return false;
            }
            if (targetHost.equals("127.0.0.1") || targetHost.equals("localhost")) {
                return false;
            }
            openExternalUrl(uri.toString());
            return true;
        }

        openExternalIntent(new Intent(Intent.ACTION_VIEW, uri), "No app available to open this link");
        return true;
    }

    private void handleDownload(String url, String userAgent, String contentDisposition, String mimeType) {
        try {
            if (url == null || url.startsWith("blob:") || url.startsWith("data:")) {
                openExternalUrl(url);
                return;
            }

            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            request.setMimeType(mimeType);
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) {
                request.addRequestHeader("cookie", cookies);
            }
            request.addRequestHeader("User-Agent", userAgent);
            request.setTitle(fileName);
            request.setDescription("Downloading via Nexus");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);

            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm != null) {
                dm.enqueue(request);
                Toast.makeText(this, "Downloading " + fileName, Toast.LENGTH_SHORT).show();
                return;
            }
        } catch (Exception ignored) {
            // Fallback to browser intent
        }
        openExternalUrl(url);
    }

    private View buildOfflineOverlay() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setGravity(Gravity.CENTER);
        container.setBackgroundColor(COLOR_OBSIDIAN);
        container.setPadding(dp(28), dp(28), dp(28), dp(28));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(24), dp(28), dp(24), dp(24));
        card.setBackground(makeRoundedDrawable(COLOR_SURFACE, COLOR_BORDER, dp(18), dp(1)));

        // Blush status dot
        View dot = new View(this);
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(COLOR_BLUSH);
        dot.setBackground(dotBg);
        LinearLayout.LayoutParams dotParams = new LinearLayout.LayoutParams(dp(12), dp(12));
        dotParams.bottomMargin = dp(16);
        card.addView(dot, dotParams);

        TextView title = new TextView(this);
        title.setText("Nexus Offline");
        title.setTextColor(COLOR_TEXT);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        title.setGravity(Gravity.CENTER);
        card.addView(title);

        offlineUrlText = new TextView(this);
        offlineUrlText.setText(getServerUrl());
        offlineUrlText.setTextColor(COLOR_BLUSH);
        offlineUrlText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        offlineUrlText.setTypeface(Typeface.MONOSPACE);
        offlineUrlText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams urlParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        urlParams.topMargin = dp(8);
        card.addView(offlineUrlText, urlParams);

        offlineDetailText = new TextView(this);
        offlineDetailText.setText("Could not reach the Nexus PC server. Check Wi-Fi / Tailscale or switch the server URL.");
        offlineDetailText.setTextColor(COLOR_MUTED);
        offlineDetailText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        offlineDetailText.setGravity(Gravity.CENTER);
        offlineDetailText.setLineSpacing(dp(2), 1.0f);
        LinearLayout.LayoutParams detailParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        detailParams.topMargin = dp(12);
        detailParams.bottomMargin = dp(22);
        card.addView(offlineDetailText, detailParams);

        // Retry button (Blush primary)
        Button retryBtn = new Button(this);
        retryBtn.setText("Retry Connection");
        retryBtn.setAllCaps(false);
        retryBtn.setTextColor(COLOR_OBSIDIAN);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        retryBtn.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        retryBtn.setBackground(makeRoundedDrawable(COLOR_BLUSH, COLOR_BLUSH, dp(12), 0));
        retryBtn.setPadding(dp(20), dp(12), dp(20), dp(12));
        retryBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                vibrateShort();
                loadNexus(getServerUrl());
            }
        });
        LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        btnParams.bottomMargin = dp(10);
        card.addView(retryBtn, btnParams);

        // Server URL button (Ghost bordered)
        Button serverBtn = new Button(this);
        serverBtn.setText("Server URL");
        serverBtn.setAllCaps(false);
        serverBtn.setTextColor(COLOR_TEXT);
        serverBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        serverBtn.setBackground(makeRoundedDrawable(Color.TRANSPARENT, COLOR_BORDER, dp(12), dp(1)));
        serverBtn.setPadding(dp(20), dp(12), dp(20), dp(12));
        serverBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                vibrateShort();
                showServerSettingsDialog();
            }
        });
        card.addView(serverBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        container.addView(card, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        return container;
    }

    private void showOfflineOverlay(String errorDetail) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                loadingBar.setVisibility(View.GONE);
                offlineUrlText.setText(getServerUrl());
                if (errorDetail != null && !errorDetail.isEmpty()) {
                    offlineDetailText.setText("Unreachable (" + errorDetail + "). Make sure Nexus server is running on your PC, or update the server URL.");
                }
                offlineOverlay.setVisibility(View.VISIBLE);
            }
        });
    }

    private void loadNexus(String url) {
        mainFrameError = false;
        offlineOverlay.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(url);
    }

    private void refreshAndroidConfigAsync(final String baseUrl) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    String clean = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
                    URL url = new URL(clean + "/api/android/config");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(4000);
                    conn.setReadTimeout(4000);
                    conn.setRequestMethod("GET");
                    if (conn.getResponseCode() == 200) {
                        BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream()));
                        StringBuilder sb = new StringBuilder();
                        String line;
                        while ((line = reader.readLine()) != null) {
                            sb.append(line);
                        }
                        reader.close();
                        JSONObject json = new JSONObject(sb.toString());
                        String srv = json.optString("serverIp", "");
                        if (srv != null && !srv.isEmpty()) {
                            rustdeskServerIp = srv;
                        }
                        String pk = json.optString("publicKey", "");
                        if (pk != null && !pk.isEmpty()) {
                            rustdeskPublicKey = pk;
                        }
                        String pwd = json.optString("defaultUnattendedPassword", "");
                        if (pwd != null && !pwd.isEmpty()) {
                            unattendedPassword = pwd;
                        }
                    }
                } catch (Exception ignored) {
                    // Keep default fallback password
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    private void showServerSettingsDialog() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                LinearLayout layout = new LinearLayout(MainActivity.this);
                layout.setOrientation(LinearLayout.VERTICAL);
                layout.setPadding(dp(20), dp(14), dp(20), dp(8));

                TextView hint = new TextView(MainActivity.this);
                hint.setText("Enter your Nexus backend URL (LAN or Tailscale).");
                hint.setTextColor(COLOR_MUTED);
                hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
                hint.setPadding(0, 0, 0, dp(10));
                layout.addView(hint);

                final EditText input = new EditText(MainActivity.this);
                input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
                input.setText(getServerUrl());
                input.setTextColor(COLOR_TEXT);
                input.setHintTextColor(COLOR_MUTED);
                input.setHint(DEFAULT_SERVER_URL);
                input.setSingleLine(true);
                input.setPadding(dp(12), dp(12), dp(12), dp(12));
                input.setBackground(makeRoundedDrawable(COLOR_OBSIDIAN, COLOR_BORDER, dp(10), dp(1)));
                input.setSelection(input.getText().length());
                layout.addView(input);

                final TextView statusView = new TextView(MainActivity.this);
                statusView.setTextColor(COLOR_MUTED);
                statusView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
                statusView.setPadding(0, dp(10), 0, 0);
                layout.addView(statusView);

                // Quick reset row
                TextView lanChip = new TextView(MainActivity.this);
                lanChip.setText("Default LAN: " + DEFAULT_SERVER_URL);
                lanChip.setTextColor(COLOR_BLUSH);
                lanChip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
                lanChip.setPadding(0, dp(10), 0, dp(4));
                lanChip.setOnClickListener(new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        input.setText(DEFAULT_SERVER_URL);
                        input.setSelection(input.getText().length());
                    }
                });
                layout.addView(lanChip);

                // Divider + 1-tap RustDesk Android config copy section
                View divider = new View(MainActivity.this);
                divider.setBackgroundColor(COLOR_BORDER);
                LinearLayout.LayoutParams divParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        dp(1)
                );
                divParams.topMargin = dp(10);
                divParams.bottomMargin = dp(10);
                layout.addView(divider, divParams);

                TextView rdTitle = new TextView(MainActivity.this);
                rdTitle.setText("RustDesk Android Config (Self-Hosted)");
                rdTitle.setTextColor(COLOR_TEXT);
                rdTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
                rdTitle.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
                layout.addView(rdTitle);

                TextView rdInfo = new TextView(MainActivity.this);
                rdInfo.setText("ID / Relay: " + rustdeskServerIp + "\nKey: " + rustdeskPublicKey);
                rdInfo.setTextColor(COLOR_MUTED);
                rdInfo.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
                rdInfo.setTypeface(Typeface.MONOSPACE);
                rdInfo.setPadding(0, dp(4), 0, dp(8));
                layout.addView(rdInfo);

                LinearLayout copyRow = new LinearLayout(MainActivity.this);
                copyRow.setOrientation(LinearLayout.HORIZONTAL);
                copyRow.addView(makeSmallCopyChip("Copy ID/Relay", rustdeskServerIp), makeWeightParams(0, dp(4)));
                copyRow.addView(makeSmallCopyChip("Copy Key", rustdeskPublicKey), makeWeightParams(dp(4), dp(4)));
                copyRow.addView(makeSmallCopyChip("Copy Pass", unattendedPassword), makeWeightParams(dp(4), 0));
                layout.addView(copyRow);

                AlertDialog.Builder builder = new AlertDialog.Builder(
                        MainActivity.this,
                        AlertDialog.THEME_DEVICE_DEFAULT_DARK
                );
                builder.setTitle("Nexus Server URL");
                builder.setView(layout);
                builder.setPositiveButton("Save & Reload", (dialog, which) -> {
                    String newUrl = normalizeUrl(input.getText().toString());
                    if (!newUrl.isEmpty()) {
                        saveServerUrl(newUrl);
                        loadNexus(newUrl);
                        refreshAndroidConfigAsync(newUrl);
                    }
                });
                builder.setNeutralButton("Test", null);
                builder.setNegativeButton("Cancel", null);

                final AlertDialog dialog = builder.create();
                dialog.setOnShowListener(d -> {
                    Button testBtn = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
                    if (testBtn != null) {
                        testBtn.setTextColor(COLOR_BLUSH);
                        testBtn.setOnClickListener(v -> {
                            final String candidate = normalizeUrl(input.getText().toString());
                            if (candidate.isEmpty()) {
                                statusView.setTextColor(Color.parseColor("#F87171"));
                                statusView.setText("Enter a valid URL starting with http:// or https://");
                                return;
                            }
                            statusView.setTextColor(COLOR_MUTED);
                            statusView.setText("Testing " + candidate + " ...");
                            testConnectionAsync(candidate, statusView);
                        });
                    }
                    Button saveBtn = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
                    if (saveBtn != null) {
                        saveBtn.setTextColor(COLOR_BLUSH);
                    }
                });
                dialog.show();
            }
        });
    }

    private void testConnectionAsync(final String candidateUrl, final TextView statusView) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                long start = System.currentTimeMillis();
                try {
                    URL url = new URL(candidateUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(4000);
                    conn.setReadTimeout(4000);
                    conn.setRequestMethod("GET");
                    final int code = conn.getResponseCode();
                    final long ms = System.currentTimeMillis() - start;
                    runOnUiThread(() -> {
                        statusView.setTextColor(Color.parseColor("#86EFAC"));
                        statusView.setText("Connected (HTTP " + code + " in " + ms + "ms)");
                    });
                } catch (final Exception e) {
                    runOnUiThread(() -> {
                        statusView.setTextColor(Color.parseColor("#F87171"));
                        statusView.setText("Failed: " + (e.getMessage() != null ? e.getMessage() : "Unreachable"));
                    });
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    private String getServerUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String saved = prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL);
        if (saved == null || saved.trim().isEmpty()) {
            return DEFAULT_SERVER_URL;
        }
        return normalizeUrl(saved);
    }

    private void saveServerUrl(String url) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putString(KEY_SERVER_URL, url).apply();
    }

    private String normalizeUrl(String raw) {
        if (raw == null) return "";
        String url = raw.trim();
        if (url.isEmpty()) return "";
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "http://" + url;
        }
        while (url.endsWith("/")) {
            url = url.substring(0, url.length() - 1);
        }
        return url;
    }

    private String safeHost(String url) {
        try {
            Uri u = Uri.parse(url);
            return u.getHost() != null ? u.getHost().toLowerCase() : "";
        } catch (Exception e) {
            return "";
        }
    }

    private void copyToClipboard(String text, boolean showToast) {
        ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard != null) {
            ClipData clip = ClipData.newPlainText("Nexus", text);
            clipboard.setPrimaryClip(clip);
        }
        if (showToast) {
            Toast.makeText(this, "Copied to clipboard", Toast.LENGTH_SHORT).show();
        }
    }

    private void openExternalUrl(String url) {
        if (url == null || url.isEmpty()) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "Cannot open URL", Toast.LENGTH_SHORT).show();
        }
    }

    private void openExternalIntent(Intent intent, String fallbackToast) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, fallbackToast, Toast.LENGTH_LONG).show();
        }
    }

    private void vibrateShort() {
        try {
            Vibrator vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(15, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                vibrator.vibrate(15);
            }
        } catch (Exception ignored) {
        }
    }

    private void launchRustDesk(final String rustdeskId, final String ip, final String deviceName) {
        runOnUiThread(() -> {
            // 1. Always copy unattended password so user can paste immediately if prompted
            copyToClipboard(unattendedPassword, false);
            vibrateShort();

            String target = (rustdeskId != null && !rustdeskId.trim().isEmpty())
                    ? rustdeskId.trim()
                    : (ip != null ? ip.trim() : "");
            String label = (deviceName != null && !deviceName.trim().isEmpty())
                    ? deviceName.trim()
                    : target;

            // 2. Try deep link rustdesk://connection/new/<id>
            if (!target.isEmpty()) {
                try {
                    Intent deepLink = new Intent(
                            Intent.ACTION_VIEW,
                            Uri.parse("rustdesk://connection/new/" + Uri.encode(target))
                    );
                    deepLink.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(deepLink);
                    Toast.makeText(
                            MainActivity.this,
                            "Opening " + label + " — pass copied (ID/Relay: " + rustdeskServerIp + ")",
                            Toast.LENGTH_LONG
                    ).show();
                    return;
                } catch (ActivityNotFoundException ignored) {
                    // Try direct package launch next
                } catch (Exception ignored) {
                }
            }

            // 3. Fallback: launch RustDesk app directly
            Intent appIntent = getPackageManager().getLaunchIntentForPackage(RUSTDESK_PACKAGE);
            if (appIntent != null) {
                appIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(appIntent);
                Toast.makeText(
                        MainActivity.this,
                        "Password copied. Connect to " + (target.isEmpty() ? label : target),
                        Toast.LENGTH_LONG
                ).show();
                return;
            }

            // 4. Not installed: clear toast + direct LAN APK download
            String rustdeskApkUrl = getServerUrl() + RUSTDESK_APK_PATH;
            Toast.makeText(
                    MainActivity.this,
                    "Install RustDesk Android to connect — downloading…",
                    Toast.LENGTH_LONG
            ).show();
            openExternalUrl(rustdeskApkUrl);
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (filePathCallback == null) {
                super.onActivityResult(requestCode, resultCode, data);
                return;
            }
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                } else if (data.getDataString() != null) {
                    results = new Uri[]{Uri.parse(data.getDataString())};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (offlineOverlay.getVisibility() != View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private Button makeSmallCopyChip(final String label, final String value) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextColor(COLOR_BLUSH);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        btn.setBackground(makeRoundedDrawable(COLOR_OBSIDIAN, COLOR_BORDER, dp(8), dp(1)));
        btn.setPadding(dp(6), dp(8), dp(6), dp(8));
        btn.setMinHeight(0);
        btn.setMinimumHeight(0);
        btn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                vibrateShort();
                copyToClipboard(value, false);
                Toast.makeText(MainActivity.this, label + " copied", Toast.LENGTH_SHORT).show();
            }
        });
        return btn;
    }

    private LinearLayout.LayoutParams makeWeightParams(int leftMarginPx, int rightMarginPx) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1.0f
        );
        p.leftMargin = leftMarginPx;
        p.rightMargin = rightMarginPx;
        return p;
    }

    private GradientDrawable makeRoundedDrawable(int fillColor, int strokeColor, int radiusPx, int strokeWidthPx) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fillColor);
        d.setCornerRadius(radiusPx);
        if (strokeWidthPx > 0) {
            d.setStroke(strokeWidthPx, strokeColor);
        }
        return d;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }

    private final class NexusJsBridge {
        @JavascriptInterface
        public boolean isAndroid() {
            return true;
        }

        @JavascriptInterface
        public void connectRustDesk(String rustdeskId, String ip, String deviceName) {
            launchRustDesk(rustdeskId, ip, deviceName);
        }

        @JavascriptInterface
        public void copyText(final String text) {
            runOnUiThread(() -> copyToClipboard(text != null ? text : "", true));
        }

        @JavascriptInterface
        public void openExternal(final String url) {
            runOnUiThread(() -> openExternalUrl(url));
        }

        @JavascriptInterface
        public void openServerSettings() {
            showServerSettingsDialog();
        }

        @JavascriptInterface
        public void vibrate() {
            vibrateShort();
        }

        @JavascriptInterface
        public String getAppVersion() {
            return APP_VERSION;
        }
    }
}
