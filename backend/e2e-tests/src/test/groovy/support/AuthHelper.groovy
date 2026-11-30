package support

import groovy.json.JsonOutput
import io.restassured.RestAssured
import io.restassured.http.ContentType
import io.restassured.response.Response
import io.restassured.specification.RequestSpecification

class AuthHelper {
    private static final Map<String, Map> USERS = [:]
    private static final Map<String, String> TOKENS = [:]
    private static final Map<String, String> IDS = [:]
    private static volatile boolean servicesReady = false

    private static final Map<String, String> READINESS_ENDPOINTS = [
            'api-gateway'    : '/actuator/health',
            'user-service'   : '/users/avatars/readiness',
            'product-service': '/products',
            'media-service'  : '/media/readiness',
            'order-service'  : '/orders/test'
    ]

    static synchronized void ensureUsersCreated() {
        awaitServicesReady()
        [TestUsers.BUYER_ROLE, TestUsers.SELLER_ROLE].each { role ->
            tokenFor(role)
        }
    }

    private static void awaitServicesReady() {
        if (servicesReady) {
            return
        }

        long deadline = System.currentTimeMillis() + 120_000L
        Map<String, Integer> statuses = [:]
        while (System.currentTimeMillis() < deadline) {
            statuses.clear()
            boolean allReady = true
            READINESS_ENDPOINTS.each { name, path ->
                int status = -1
                try {
                    status = RestAssured.given()
                            .baseUri(E2EConfig.BASE_URL).relaxedHTTPSValidation()
                            .get(path)
                            .statusCode()
                } catch (Exception ignored) {
                    // gateway may still be starting; retry until the deadline
                }
                statuses[name] = status
                if (status < 200 || status >= 500) {
                    allReady = false
                }
            }
            if (allReady) {
                servicesReady = true
                return
            }
            Thread.sleep(2000L)
        }

        throw new IllegalStateException(
                "Services did not become reachable through the gateway within 120s: ${statuses}")
    }

    static synchronized Map userFor(String role) {
        USERS.computeIfAbsent(role) {
            (role == TestUsers.SELLER_ROLE) ? TestUsers.seller() : TestUsers.buyer()
        }
    }

    static synchronized String tokenFor(String role) {
        TOKENS.computeIfAbsent(role) {
            def user = userFor(role)
            register(user, true)
            login(user).token
        }
    }

    static synchronized String idFor(String role) {
        IDS.computeIfAbsent(role) {
            RestAssured.given().baseUri(E2EConfig.BASE_URL).relaxedHTTPSValidation()
                    .header("Authorization", "Bearer ${tokenFor(role)}")
                    .get("/users/me")
                    .then().statusCode(200)
                    .extract().path("id")
        }
    }

    static Map register(Map user, boolean allowExisting = false) {
        Response response = RestAssured.given()
                .baseUri(E2EConfig.BASE_URL).relaxedHTTPSValidation()
                .contentType(ContentType.MULTIPART)
                .multiPart("name", user.name)
                .multiPart("email", user.email)
                .multiPart("password", user.password)
                .multiPart("role", user.role)
                .post("/users/auth/register")

        if (!(response.statusCode() in [200, 201])) {
            if (allowExisting && response.statusCode() == 409) {
                return [email: user.email, role: user.role]
            }
            throw new IllegalStateException(
                    "Registration failed for ${user.email}: " +
                            "${response.statusCode()} ${response.asString()}")
        }

        return response.as(Map)
    }

    static Map login(Map user) {
        return login(user.email as String, user.password as String)
    }

    static Map login(String email, String password) {
        Response response = RestAssured.given()
                .baseUri(E2EConfig.BASE_URL).relaxedHTTPSValidation()
                .contentType(ContentType.JSON)
                .body(JsonOutput.toJson([email: email, password: password]))
                .post("/users/auth/login")

        if (response.statusCode() != 200) {
            throw new IllegalStateException(
                    "Login failed for ${email}: " +
                            "${response.statusCode()} ${response.asString()}")
        }

        def token = response.path("token") as String
        if (!token) {
            throw new IllegalStateException("Login for ${email} returned no token")
        }

        return [token: token, expiresAt: response.path("expiresAt")]
    }

    static RequestSpecification anonymous() {
        RestAssured.given().baseUri(E2EConfig.BASE_URL).relaxedHTTPSValidation()
                .contentType(ContentType.JSON)
    }

    static RequestSpecification as(String role) {
        anonymous().header("Authorization", "Bearer ${tokenFor(role)}")
    }
}
