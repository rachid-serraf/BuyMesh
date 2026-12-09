import { expect, test } from '@playwright/test';

const apiOrigin = 'https://localhost:8080';
const product = {
  id: 'mug-1',
  name: 'Ceramic Mug',
  price: 18.5,
  image: null,
  category: 'HOME',
  createdAt: '2025-01-01T00:00:00.000Z',
};
const orderId = 'order-123';
const buyer = {
  id: 'buyer-1',
  name: 'Taylor Shopper',
  email: 'taylor.shopper@example.test',
  role: 'CLIENT',
};

test('shopper can register, place an order, review it, and log out', async ({ page }) => {
  let cartItems: Array<{
    productId: string;
    sellerId: string;
    name: string;
    unitPrice: number;
    imageId: string | null;
    quantity: number;
  }> = [];
  let registeredForm = '';
  let submittedAddress: Record<string, string> | undefined;

  const cartResponse = () => ({
    id: 'cart-1',
    userId: buyer.id,
    items: cartItems,
  });
  const orderResponse = () => ({
    id: orderId,
    buyerId: buyer.id,
    status: 'PENDING',
    items: [
      {
        productId: product.id,
        name: product.name,
        price: product.price,
        quantity: 1,
      },
    ],
    total: product.price + 4.99,
    address: submittedAddress,
    createdAt: '2026-12-09T12:00:00.000Z',
  });

  await page.route(`${apiOrigin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type',
    };

    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }

    const fulfillJson = (json: unknown, status = 200) =>
      route.fulfill({ status, headers: corsHeaders, json });

    if (url.pathname === '/users/auth/register' && request.method() === 'POST') {
      registeredForm = request.postData() ?? '';
      await fulfillJson({ token: 'registration-token' }, 201);
      return;
    }

    if (url.pathname === '/users/auth/login' && request.method() === 'POST') {
      const credentials = request.postDataJSON() as { email: string; password: string };
      if (credentials.email !== buyer.email || credentials.password !== 'shopper-password') {
        await fulfillJson({ detail: 'Invalid credentials' }, 401);
        return;
      }

      await fulfillJson({
        token: 'shopper-token',
        expiresAt: '2099-12-31T23:59:59.000Z',
      });
      return;
    }

    if (url.pathname === '/users/me' && request.method() === 'GET') {
      await fulfillJson(buyer);
      return;
    }

    if (url.pathname === '/products' && request.method() === 'GET') {
      await fulfillJson(url.searchParams.has('beforeTime') ? [] : [product]);
      return;
    }

    if (url.pathname === '/cart/items' && request.method() === 'GET') {
      await fulfillJson(cartResponse());
      return;
    }

    if (url.pathname === '/cart/items' && request.method() === 'POST') {
      const itemRequest = request.postDataJSON() as { productId: string; quantity: number };
      if (itemRequest.productId === product.id) {
        cartItems = [
          {
            productId: product.id,
            sellerId: 'seller-1',
            name: product.name,
            unitPrice: product.price,
            imageId: null,
            quantity: itemRequest.quantity,
          },
        ];
      }
      await fulfillJson(cartResponse());
      return;
    }

    if (url.pathname === '/cart/checkout' && request.method() === 'POST') {
      const checkoutRequest = request.postDataJSON() as {
        address: Record<string, string>;
      };
      submittedAddress = checkoutRequest.address;
      cartItems = [];
      await fulfillJson({ valid: true, issues: [], cart: cartResponse() });
      return;
    }

    if (url.pathname === '/orders/me' && request.method() === 'GET') {
      await fulfillJson({
        content: [orderResponse()],
        page: 0,
        size: 10,
        totalElements: 1,
        totalPages: 1,
      });
      return;
    }

    if (url.pathname === `/orders/${orderId}` && request.method() === 'GET') {
      await fulfillJson(orderResponse());
      return;
    }

    await fulfillJson({ detail: `Unexpected API request: ${request.method()} ${url.pathname}` }, 404);
  });

  await page.goto('/register');
  await page.getByLabel('Full name').fill(buyer.name);
  await page.getByLabel('Email').fill(buyer.email);
  await page.locator('#reg-password').fill('shopper-password');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(() => registeredForm).toContain(buyer.email);
  await expect(page.getByLabel('Email')).toHaveValue(buyer.email);
  await page.locator('#login-password').fill('shopper-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');

  await page.getByRole('button', { name: `Add ${product.name} to cart` }).click();
  await expect(page.getByRole('status')).toContainText('Added to cart');
  await page.getByRole('link', { name: 'View cart' }).click();
  await expect(page.getByRole('heading', { name: 'Shopping cart' })).toBeVisible();
  await expect(page.locator('.cart-page app-cart-item')).toContainText(product.name);
  await expect(page.locator('.summary-total')).toContainText('$23.49');

  await page.getByRole('button', { name: 'Proceed to checkout' }).click();
  const addressDialog = page.getByRole('dialog');
  await addressDialog.getByLabel('Full name').fill(buyer.name);
  await addressDialog.getByLabel('Phone').fill('+1 555 0100');
  await addressDialog.getByLabel('Country').fill('United States');
  await addressDialog.getByLabel('Address line 1').fill('1 Main Street');
  await addressDialog.getByLabel('City').fill('Springfield');
  await addressDialog.getByLabel('Postal code').fill('62701');
  await addressDialog.getByRole('button', { name: 'Save & continue' }).click();

  await expect(page.locator('.cart-page .alert-success')).toContainText(
    'Order placed successfully',
  );
  await expect.poll(() => submittedAddress?.line1).toBe('1 Main Street');
  await page.getByRole('link', { name: 'View orders' }).click();
  await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
  await page.getByRole('link', { name: `View order ${orderId}` }).click();

  await expect(page.getByRole('heading', { name: `#${orderId}` })).toBeVisible();
  await expect(page.locator('.order-items')).toContainText(product.name);
  await expect(page.locator('address')).toContainText('1 Main Street');

  await page.getByRole('button', { name: 'Open user menu' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});