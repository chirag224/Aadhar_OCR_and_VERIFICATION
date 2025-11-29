import { useState } from 'react';
import axios from 'axios';
import './App.css';

export default function App() {
  const [front, setFront] = useState(null);
  const [back, setBack] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleUpload = async () => {
    if (!front) return alert('Front image is required'); // Back is optional in your logic now

    const formData = new FormData();
    formData.append('front', front);
    if (back) formData.append('back', back);

    try {
      setLoading(true);
      // 1. Send images to backend
      const res = await axios.post('http://localhost:5000/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      // 2. The Backend has already done the OCR and Regex. 
      // We just need to save the final data.
      console.log("Backend Response:", res.data); // Debugging
      setResult(res.data);

    } catch (err) {
      console.error(err);
      alert('Error processing document');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container">
      <h1>Aadhaar OCR Scanner</h1>

      <div className="upload-section">
        <div>
          <label>Front Image (Required): </label>
          <input type="file" accept="image/*" onChange={e => setFront(e.target.files[0])} />
        </div>
        <div>
          <label>Back Image (Optional): </label>
          <input type="file" accept="image/*" onChange={e => setBack(e.target.files[0])} />
        </div>
      </div>

      <button onClick={handleUpload} disabled={loading} style={{marginTop: '20px'}}>
        {loading ? 'Processing on Server...' : 'Upload & Scan'}
      </button>

      {result && (
        <div className="result-container" style={{ marginTop: '30px', textAlign: 'left', border: '1px solid #ccc', padding: '20px' }}>
          <h2>Scanner Results</h2>
          
          <div className="field-group">
            <h3>Extracted Details</h3>
            <p><strong>Name:</strong> {result.name}</p>
            <p><strong>Date of Birth:</strong> {result.dob}</p>
            <p><strong>Gender:</strong> {result.gender}</p>
            <p style={{background: '#e0f7fa', padding: '5px'}}>
              <strong>Aadhaar Number:</strong> {result.aadhaarNumber}
            </p>
          </div>

          <div className="field-group">
            <h3>Address Details (from Back)</h3>
            <p><strong>Address:</strong> {result.address}</p>
          </div>

          <div className="field-group">
            <h3>Validation Status</h3>
            <p>
              <strong>QR Signature Valid: </strong> 
              {result.qrValid 
                ? <span style={{color: 'green'}}>Yes ✅</span> 
                : <span style={{color: 'red'}}>No / QR Not Readable ❌</span>
              }
            </p>
          </div>
        </div>
      )}
    </div>
  );
}