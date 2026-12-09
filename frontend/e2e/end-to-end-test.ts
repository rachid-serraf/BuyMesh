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

test('seller can register, manage a product, view analytics, and confirm an order', async ({
  page,
}) => {
  const seller = {
    id: 'seller-1',
    name: 'Morgan Maker',
    email: 'morgan.maker@example.test',
    role: 'SELLER',
  };
  const sellerProductId = 'seller-product-1';
  const sellerOrderId = 'seller-order-1';
  let sellerProduct = {
    id: sellerProductId,
    name: 'Handmade Ceramic Vase',
    description: 'Hand-thrown stoneware vase with a glazed finish.',
    price: 35.5,
    quantity: 8,
    category: 'HOME',
    userId: seller.id,
    imagesIds: ['seller-cover-1'],
  };
  let orderStatus = 'PENDING';
  let registrationForm = '';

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
      registrationForm = request.postData() ?? '';
      await fulfillJson({ token: 'registration-token' }, 201);
      return;
    }

    if (url.pathname === '/users/auth/login' && request.method() === 'POST') {
      const credentials = request.postDataJSON() as { email: string; password: string };
      if (credentials.email !== seller.email || credentials.password !== 'seller-password') {
        await fulfillJson({ detail: 'Invalid credentials' }, 401);
        return;
      }

      await fulfillJson({
        token: 'seller-token',
        expiresAt: '2099-12-31T23:59:59.000Z',
      });
      return;
    }

    if (url.pathname === '/users/me' && request.method() === 'GET') {
      await fulfillJson(seller);
      return;
    }

    if (url.pathname === '/products/categories' && request.method() === 'GET') {
      await fulfillJson(['HOME', 'ELECTRONICS', 'BOOKS']);
      return;
    }

    if (url.pathname === '/media' && request.method() === 'POST') {
      await fulfillJson([{ imagesId: 'seller-cover-1', status: 'PENDING' }]);
      return;
    }

    if (url.pathname === '/products' && request.method() === 'GET') {
      await fulfillJson([]);
      return;
    }

    if (url.pathname === '/products/user' && request.method() === 'GET') {
      await fulfillJson([sellerProduct]);
      return;
    }

    if (url.pathname === '/products' && request.method() === 'POST') {
      const payload = request.postDataJSON() as typeof sellerProduct;
      sellerProduct = { ...sellerProduct, ...payload };
      await fulfillJson({ id: sellerProductId }, 201);
      return;
    }

    if (url.pathname === `/products/${sellerProductId}` && request.method() === 'GET') {
      await fulfillJson(sellerProduct);
      return;
    }

    if (url.pathname === `/products/${sellerProductId}` && request.method() === 'PUT') {
      const payload = request.postDataJSON() as typeof sellerProduct;
      sellerProduct = { ...sellerProduct, ...payload };
      await fulfillJson({ id: sellerProductId });
      return;
    }

    if (url.pathname === '/orders/stats/seller' && request.method() === 'GET') {
      await fulfillJson({
        totalRevenue: 71,
        ordersCount: 1,
        unitsSold: 2,
        bestSellingProducts: [
          { productId: sellerProductId, name: sellerProduct.name, unitsSold: 2, revenue: 71 },
        ],
        revenueByMonth: [{ month: '2026-12', revenue: 71, unitsSold: 2 }],
      });
      return;
    }

    if (url.pathname === '/orders/seller' && request.method() === 'GET') {
      await fulfillJson({
        content: [
          {
            id: sellerOrderId,
            status: orderStatus,
            items: [{ productId: sellerProductId, name: sellerProduct.name, price: 35.5, quantity: 2 }],
            total: 71,
            createdAt: '2026-12-09T12:00:00.000Z',
          },
        ],
        page: 0,
        size: 10,
        totalElements: 1,
        totalPages: 1,
      });
      return;
    }

    if (url.pathname === `/orders/${sellerOrderId}/status` && request.method() === 'PATCH') {
      const update = request.postDataJSON() as { status: string };
      orderStatus = update.status;
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }

    await fulfillJson({ detail: `Unexpected API request: ${request.method()} ${url.pathname}` }, 404);
  });

  await page.goto('/register');
  await page.locator('.role-options label').filter({ hasText: 'Sell' }).click();
  await expect(page.locator('input[value="SELLER"]')).toBeChecked();
  await page.getByLabel('Full name').fill(seller.name);
  await page.getByLabel('Email').fill(seller.email);
  await page.locator('#reg-password').fill('seller-password');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(() => registrationForm).toContain(seller.email);
  await expect.poll(() => registrationForm).toContain('SELLER');
  await page.locator('#login-password').fill('seller-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'New product' })).toBeVisible();

  await page.getByRole('link', { name: 'New product' }).click();
  await expect(page.getByRole('heading', { name: 'New product' })).toBeVisible();
  await page.locator('#pf-name').fill(sellerProduct.name);
  await page
    .locator('#pf-description')
    .fill('Hand-thrown stoneware vase with a glazed finish.');
  await page.locator('#pf-price').fill(String(sellerProduct.price));
  await page.locator('#pf-quantity').fill(String(sellerProduct.quantity));
  await page.locator('.category-options label').filter({ hasText: 'Home' }).click();
  await expect(page.locator('.category-options input[type="radio"]').first()).toBeChecked();
  await page.locator('.add-tile input[type="file"]').setInputFiles({
    name: 'vase.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l40AAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await expect(page.getByRole('button', { name: 'Save product' })).toBeEnabled();
  await page.getByRole('button', { name: 'Save product' }).click();

  await expect(page).toHaveURL(`/products/${sellerProductId}`);
  await expect(page.getByRole('heading', { name: sellerProduct.name })).toBeVisible();
  await expect(page.getByText('Sellers cannot buy products or add them to the cart.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Edit product' })).toBeVisible();
  await page.locator('#pf-price').fill('38.25');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page).toHaveURL(`/products/${sellerProductId}`);
  await expect(page.locator('.current-price')).toContainText('$38.25');

  await page.getByRole('link', { name: 'Analytics' }).click();
  await expect(page.getByRole('heading', { name: 'Your store performance' })).toBeVisible();
  await expect(page.getByText('$71.00', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Incoming orders' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.locator('.orders-table-wrap app-status-badge')).toContainText('Confirmed');
});