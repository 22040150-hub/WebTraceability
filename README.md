# Product Traceability System

## Overview

This web application provides a professional user interface for querying and displaying product traceability information from a PostgreSQL database. The system allows users to search for products using either JSN (Joint Serial Number) or GOK (Global Order Key) identifiers and displays comprehensive information about the product's manufacturing journey.

## Features

- **Simple Search Interface**: Easy-to-use search functionality with support for JSN and GOK codes
- **Comprehensive Product Information**: Displays detailed information about parts, including category, timestamps, and ZPL data
- **Station Tracking**: Shows the current and previous stations in the manufacturing process
- **Process Timeline**: Visual representation of all processes the product has undergone
- **Marriage Information**: Details about component relationships and assemblies
- **Export Capabilities**: Export data as JSON or print the information
- **Responsive Design**: Works on desktop and mobile devices
- **Professional UI/UX**: Clean, intuitive interface following modern design principles

## Project Structure

```
├── index.html          # Main HTML structure
├── styles.css         # CSS styling
├── script.js          # JavaScript functionality
└── README.md          # Documentation
```

## Implementation Details

### Frontend

The frontend is built with vanilla HTML, CSS, and JavaScript, making it lightweight and easy to deploy. The UI is designed with a focus on clarity and usability, featuring:

- Card-based layout for organized information display
- Timeline visualization for process history
- Relationship diagrams for marriage data
- Loading states and error handling
- Responsive design for all device sizes

### Backend Integration

Currently, the application uses sample data for demonstration purposes. To connect it to your PostgreSQL database:

1. Create a backend API endpoint that calls the `get_full_traceability` PostgreSQL function
2. Update the `fetchTraceabilityData` function in `script.js` to make actual API calls

Example backend implementation (pseudocode):

```javascript
// Node.js with Express example
app.get('/api/traceability', async (req, res) => {
  try {
    const { code, type } = req.query;
    const result = await db.query(
      'SELECT get_full_traceability($1) AS data',
      [code]
    );
    res.json(result.rows[0].data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

Then update the frontend:

```javascript
// In script.js, replace the fetchTraceabilityData function
function fetchTraceabilityData(code, type) {
  return fetch(`/api/traceability?code=${encodeURIComponent(code)}&type=${encodeURIComponent(type)}`)
    .then(response => {
      if (!response.ok) {
        throw new Error('No part found with the provided code.');
      }
      return response.json();
    });
}
```

## PostgreSQL Function

The application is designed to work with the following PostgreSQL function:

```sql
CREATE OR REPLACE FUNCTION get_full_traceability(jsn_or_gok TEXT) 
RETURNS JSONB AS $$ 
-- Function implementation as provided
$$ LANGUAGE plpgsql;
```

This function returns a JSON object containing all traceability information for a product identified by either JSN or GOK.

## Deployment

To deploy this application:

1. Host the HTML, CSS, and JavaScript files on a web server
2. Set up a backend API that connects to your PostgreSQL database
3. Configure CORS if your frontend and backend are on different domains
4. Update the API endpoint URL in the JavaScript code

## Future Enhancements

- User authentication and access control
- Advanced filtering and search capabilities
- Real-time updates for active production lines
- Integration with QR code scanning for mobile devices
- Historical data visualization and reporting
- Multi-language support

## License

This project is licensed under the MIT License - see the LICENSE file for details.