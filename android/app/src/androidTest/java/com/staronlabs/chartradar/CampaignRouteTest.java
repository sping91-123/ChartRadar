package com.staronlabs.chartradar;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class CampaignRouteTest {
    private Uri receivedRoute(String market, String destination) {
        String data = "campaign=event-radar&market=" + market + "&returnTo=" + Uri.encode(destination);
        return Uri.parse(MainActivity.campaignRoute(MainActivity.installCampaignUri(data)));
    }

    @Test
    public void installDataRetainsBothMarketsAndTheirEvents() {
        String coin = "/?event=88a9ce98-5ec4-4cd0-bc07-fbca44d979f5&asset=xtz";
        String stock = "/?event=sec-0001045810-26-000075&asset=nvda";
        Uri coinRoute = receivedRoute("crypto", coin);
        Uri stockRoute = receivedRoute("stocks", stock);
        assertEquals("/pro", coinRoute.getPath());
        assertEquals("crypto", coinRoute.getQueryParameter("market"));
        assertEquals(coin, coinRoute.getQueryParameter("returnTo"));
        assertEquals("stocks", stockRoute.getQueryParameter("market"));
        assertEquals(stock, stockRoute.getQueryParameter("returnTo"));
        assertEquals("/?view=alerts", receivedRoute("crypto", "/?view=alerts").getQueryParameter("returnTo"));
        assertEquals("/?asset=binance-utf8-e88cb6",
                receivedRoute("crypto", "/?asset=binance-utf8-e88cb6").getQueryParameter("returnTo"));
    }

    @Test
    public void dropsUnrelatedDataAndAcceptsExistingCampaigns() {
        assertNull(MainActivity.installCampaignUri("campaign=other"));
        assertNull(MainActivity.campaignRoute(Uri.parse("https://example.test/pro?market=stocks")));
        for (String path : new String[]{"https://example.test", "/account", "/?asset=btc&email=private", "/?event=bad&asset=xtz", "/?asset=btc#fragment"}) {
            assertNull(receivedRoute("crypto", path).getQueryParameter("returnTo"));
        }
        Uri legacy = Uri.parse(MainActivity.campaignRoute(MainActivity.installCampaignUri("campaign=coin-pro-v2&route=alts")));
        assertEquals("crypto", legacy.getQueryParameter("market"));
        assertEquals("alts", legacy.getQueryParameter("route"));
    }
}
